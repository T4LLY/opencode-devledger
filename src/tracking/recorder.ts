import { randomUUID } from "node:crypto";
import { readFile, lstat } from "node:fs/promises";
import { isAbsolute, relative } from "node:path";
import type { ExecutionObservation, ObservationLocation, SessionInspector, ToolCatalog, VcsDiffReader } from "@t4lly/opencode-version-adapter";
import type { Entry, Fields, RecordIdentity, Category } from "../schema/record.js";
import { key } from "../schema/record.js";
import { eventFields, type HostEvent, toolInput, toolOutput, omitToolBody } from "../normalizer/events.js";
import { fileRef, list, obj, pick, safe, str, textValue } from "../normalizer/values.js";
import { verification } from "../normalizer/verification.js";
import { Journal } from "../storage/journal.js";
import { resolveJournalRoot } from "../storage/project.js";
import { observeGitChanges } from "../storage/git.js";
import { ToolEvidence, classification } from "./tool-evidence.js";
import { observeHostDiff } from "../storage/host-diff.js";
import { Scope } from "./scope.js";
import { callKey, createSession, executionOwners, union, type Owners, type SessionState } from "./associations.js";

const observed = () => new Date().toISOString();
const hookID = () => `hook:${randomUUID()}`;
function related(owners: Owners): Fields { return { "Related messages": owners.map(r => ({ session: r.session, message: r.message })), Attribution: owners.length > 1 ? "shared execution; not individual causality" : "observed association" }; }

export class Recorder {
  private sessions = new Map<string, SessionState>();
  private prompts = new Map<string, string>();
  private seen = new Set<string>();
  private pendingHooks = new Map<string, ExecutionObservation[]>();
  private childrenWaiting = new Map<string, HostEvent[]>();
  private childHooksWaiting = new Map<string, ExecutionObservation[]>();
  private projectState?: { root: string; journal: Journal };
  private scope: Scope;
  private toolEvidence: ToolEvidence;
  constructor(private readonly location: ObservationLocation, inspector: SessionInspector, private readonly warn: (code: string) => void, catalog?: ToolCatalog, private readonly vcsDiff?: VcsDiffReader) {
    this.toolEvidence = new ToolEvidence(catalog);
    this.scope = new Scope(location, inspector);
  }
  private async project() {
    if (!this.projectState) {
      const root = await resolveJournalRoot(this.location.directory, this.location.projectDirectory);
      if (relative(root, this.location.projectDirectory) !== "") this.warn("journal-root-corrected");
      this.projectState = { root, journal: new Journal(root, this.warn) };
    }
    return this.projectState;
  }
  private session(id: string) {
    let s = this.sessions.get(id); if (!s) { s = createSession(); this.sessions.set(id, s); } return s;
  }
  private async scoped(id: string): Promise<boolean> {
    const info = await this.scope.session(id);
    if (!info) return false;
    this.session(id).parent ??= info.parentID;
    return true;
  }
  private async write(owners: Owners, entry: Entry) {
    if (!owners.length) { this.warn("unresolved-attribution"); return 0; }
    let appended = 0;
    for (const r of owners) {
      try { if (await (await this.project()).journal.write(r, { ...entry, fields: { ...entry.fields, ...related(owners) } })) appended++; }
      catch { this.warn("journal-write-failed"); }
    }
    return appended;
  }
  private async emit(e: HostEvent, owners: Owners, category: Category, fields: Fields = {}, texts: string[] = [], section: Entry["section"] = "Timeline", suffix = "") {
    return this.write(owners, { id: e.id + suffix, section, ...(section === "Timeline" ? { category } : {}), fields: { ...eventFields(e), ...fields }, texts });
  }
  private notificationOwners(parent: string, childID: string | undefined): Owners {
    const child = childID ? this.sessions.get(childID) : undefined;
    return child && child.parent === parent && !child.invalidated && !child.childAmbiguous ? child.childOwners ?? [] : [];
  }
  private async accept(e: HostEvent, s: SessionState) {
    const d = e.data, id = str(d.inboxID), item = obj(d.item), payload = obj(item.payload);
    if (!id) return;
    if (item.type === "synthetic") {
      const metadata = obj(payload.metadata), childID = metadata.source === "subagent" ? str(metadata.childID) : undefined;
      // Track the notification separately from accepted user inputs. Only a
      // verified child link may add owners when this inbox item is delivered.
      const targets = this.notificationOwners(e.session, childID);
      s.synthetic.set(id, targets.length ? childID : undefined);
      if (targets.length) {
        await this.emit(e, targets, "Subagent", { Child: childID, State: metadata.state, Agent: metadata.agent, "Notification ID": id }, typeof payload.text === "string" ? [payload.text] : []);
      } else if (metadata.source === "subagent") this.warn("subagent-notification-origin-unavailable");
      return;
    }
    if (item.type !== "user" || typeof payload.text !== "string") return;
    if (!await this.scoped(e.session)) return;
    if (s.parent && !s.fork) return; // internal child prompt, not a new user record
    const r: RecordIdentity = { session: e.session, message: id, created: e.created };
    const original = this.prompts.get(key(e.session,id)); this.prompts.delete(key(e.session,id));
    const fields = { ...eventFields(e), Delivery: item.delivery, "Observation coverage":"live observations only; downtime not replayed", "Input source": original === undefined ? "accepted; pre-hook original unavailable" : "accepted and hook-observed", Attachments: list(payload.files).map(fileRef), Agents: list(payload.agents).map(a => pick(a,["name","mention"])), Skills: list(payload.skills).map(a => pick(a,["name","id"])), Fork: s.fork };
    const texts = original !== undefined && original !== payload.text ? [original, payload.text] : [payload.text];
    try {
      const project = await this.project();
      await project.journal.write(r, { id: e.id, section: "Prompt", fields: { ...fields, "Session directory": this.location.directory, "Journal project root": project.root, "Text order": texts.length === 2 ? ["hook-observed", "accepted"] : ["accepted"] }, texts }, true);
      s.accepted.set(id, r);
    } catch { this.warn("journal-create-failed"); }
  }
  async host(e: HostEvent, replay = false): Promise<void> {
    if (!replay) {
      if (this.seen.has(e.id)) return;
      if (e.type === "session.moved" && this.sessions.has(e.session)) {
        this.seen.add(e.id);
        const moved = this.sessions.get(e.session)!;
        moved.invalidated = true; moved.delivered = []; moved.steps.clear(); moved.calls.clear(); moved.shells.clear();
        this.warn("session-moved-attribution-unavailable");
        return;
      }
      // Location-less usage updates are global too; require verified session ownership.
      if (e.location && !await this.scope.event(e.session, e.location)) return;
      if (!e.location && !await this.scoped(e.session)) return;
      this.seen.add(e.id);
    }
    const d = e.data, s = this.session(e.session), type = e.type;
    if (!replay && typeof e.durable.seq === "number") {
      if (s.lastSequence !== undefined && e.durable.seq < s.lastSequence && /^(session\.(inbox|execution|step\.started|moved|forked|created))/.test(type)) { this.warn("out-of-order-state-event"); return; }
      s.lastSequence = Math.max(s.lastSequence ?? -1,e.durable.seq);
    }
    if (type === "session.created") { s.parent = str(d.parentID); return; }
    if (type === "session.forked") { s.fork = pick(d,["parentID","boundary"]); return; }
    if (type === "session.moved") { s.invalidated = true; s.delivered = []; s.steps.clear(); s.calls.clear(); this.warn("session-moved-attribution-unavailable"); return; }
    if (type === "session.inbox.enqueued") { await this.accept(e,s); return; }
    if (s.parent && !s.childOwners && !s.fork) {
      // Child can emit events before its parent call's progress or terminal result arrives.
      const waiting = this.childrenWaiting.get(e.session) ?? [];
      waiting.push(e); this.childrenWaiting.set(e.session,waiting); return;
    }
    if (s.invalidated || s.childAmbiguous) return;
    const inbox = str(d.inboxID), message = str(d.assistantMessageID), call = str(d.id);
    const owners = executionOwners(s);
    const step = message ? s.steps.get(message) : undefined;
    if (type === "session.inbox.delivered" || type === "session.inbox.cancelled" || type === "session.inbox.delivery.changed") {
      if (inbox && s.synthetic.has(inbox)) {
        const childID = s.synthetic.get(inbox);
        // Recheck at delivery: a child may have been reused or invalidated
        // since enqueue. Never infer an origin from the current prompt.
        const targets = this.notificationOwners(e.session, childID);
        if (targets.length) {
          const appended = await this.emit(e, targets, "Subagent", { Child: childID, "Notification ID": inbox, Delivery: d.delivery, Status: type.split(".").at(-1) });
          if (type.endsWith("delivered")) {
            if (appended === targets.length) s.delivered = union(s.delivered, targets);
            else this.warn("delivery-not-new-or-unpersisted");
          }
        } else if (childID) this.warn("subagent-notification-origin-unavailable");
        if (!type.endsWith("changed")) s.synthetic.delete(inbox);
        return;
      }
      let r = inbox ? s.accepted.get(inbox) : undefined;
      let resumedFromDisk = false;
      if (!r && inbox && await this.scoped(e.session) && (!s.parent || s.fork)) {
        try { r=await (await this.project()).journal.lookup(e.session,inbox); }
        catch { this.warn("record-resume-unavailable"); return; }
        if(r) { s.accepted.set(inbox,r); resumedFromDisk = true; }
      }
      if (r) {
        // A persisted delivery can be replayed after restart. It proves an
        // historical association, not that the input belongs to this execution.
        // Use the atomic append result, rather than a separate check/read race.
        const appended = await this.emit(e,[r],"Input", { Delivery: d.delivery, Status: type.split(".").at(-1), "Observation coverage":resumedFromDisk ? "existing journal resumed; downtime events not replayed" : "live observations only; downtime events not replayed" });
        if (type.endsWith("delivered")) {
          if (appended === 1) s.delivered = union(s.delivered,[r]);
          else this.warn("delivery-not-new-or-unpersisted");
        }
      }
      return;
    }
    if (type === "session.execution.started") {
      s.active = true; s.latestStep = undefined; s.executionStarted = e.created;
      if (owners.length) await this.emit(e,owners,"Execution",{ Status: "started" });
      return;
    }
    if (type === "session.step.started" && message) {
      if (!owners.length) { if (s.accepted.size || s.parent) this.warn("step-origin-unavailable"); return; }
      s.steps.set(message,{ owners, started: typeof d.started === "number" ? d.started : e.created, texts: new Map(), pending: new Map() }); s.latestStep = message;
      await this.emit(e,owners,"Step",{ Message: message, ...pick(d,["agent","model","snapshot","started"]) });
      const pending = this.pendingHooks.get(key(e.session,message)) ?? []; this.pendingHooks.delete(key(e.session,message));
      for (const observation of pending) await this.hook(observation);
      return;
    }
    if (type === "session.text.delta" && step && typeof d.delta === "string" && typeof d.ordinal === "number") {
      step.pending.set(d.ordinal,(step.pending.get(d.ordinal) ?? "") + d.delta); return;
    }
    if (type === "session.text.ended" && step && typeof d.text === "string" && typeof d.ordinal === "number") {
      step.pending.delete(d.ordinal); step.texts.set(d.ordinal,d.text);
      await this.emit(e,step.owners,"Assistant",{ Message: message, Ordinal: d.ordinal, Completeness: "ended" },[d.text]); return;
    }
    if (type === "session.step.ended" || type === "session.step.failed") {
      if (!step) return;
      step.finish = str(d.finish); step.failed = type.endsWith("failed");
      await this.emit(e,step.owners,"Step",{ Message: message, ...pick(d,["finish","rawFinish","cost","tokens","snapshot","files"]), ...(Array.isArray(d.files) ? { "File observation basis": "host Step file list; individual change actor and diff completeness not established" } : {}), Duration: e.created - step.started, Error: safe(d.error) });
      if (step.owners.length && Array.isArray(d.files) && d.files.length) {
        const {root} = await this.project();
        const git = await observeGitChanges(root);
        await this.emit(e,step.owners,"Git",{ Message:message, ...git.fields },git.texts,"Timeline",":git");
        if (this.vcsDiff && relative(root, this.location.projectDirectory) === "") {
          const diff = await observeHostDiff(this.vcsDiff,this.location,d.files,git.fields);
          await this.emit(e,step.owners,"File Modified",{ Message:message,...diff.fields },diff.texts,"Timeline",":host-vcs");
        }
      }
      return;
    }
    if (type.startsWith("session.execution.") && type !== "session.execution.started") {
      const terminal = s.latestStep && s.steps.get(s.latestStep);
      const outcome = type.split(".").at(-1);
      const targets = union(owners,terminal ? terminal.owners : []);
      for (const [mid, st] of s.steps) {
        if (!st.pending.size) continue;
        for (const [ordinal, text] of st.pending) await this.emit(e,st.owners,"Assistant",{ Message: mid, Ordinal: ordinal, Completeness: "incomplete" },[text],"Timeline",`:partial:${mid}:${ordinal}`);
        st.pending.clear();
      }
      if (outcome === "succeeded") {
        const texts = terminal && !terminal.failed && terminal.finish === "stop" ? [...terminal.texts].sort(([a],[b])=>a-b).map(([,text])=>text) : [];
        const confirmed = texts.length && terminal ? terminal.owners : [];
        const unavailable = targets.filter(r => !confirmed.some(c => key(c.session,c.message) === key(r.session,r.message)));
        if (confirmed.length) await this.emit(e,confirmed,"Assistant",{ Classification: "terminal-response-candidate", Message: s.latestStep },texts,"Result",":result");
        if (unavailable.length) await this.emit(e,unavailable,"Assistant",{ Classification: "unavailable" },[],"Result",":result-unavailable");
      }
      if (targets.length) await this.emit(e,targets,"Execution",{ "Execution status": outcome, Error: safe(d.error), Reason: d.reason, "Background jobs": s.background, Duration: s.executionStarted === undefined ? undefined : e.created - s.executionStarted },[],"Statistics");
      s.lastCompleted = targets; s.delivered = []; s.active = false; s.latestStep = undefined; s.executionStarted = undefined; s.background = undefined;
      return;
    }
    if (type === "session.tool.input.started" && step && call && typeof d.name === "string") {
      const ck = callKey(message!,call), existing = s.calls.get(ck);
      const namespace = existing?.name === d.name ? existing.namespace : await this.toolEvidence.namespace(d.name);
      s.calls.set(ck,{ owners: step.owners, name:d.name, message:message!, session:e.session, namespace });
      const classified = classification(d.name,namespace);
      await this.emit(e,step.owners,classified.category,{ Tool:d.name, Call:call, Message:message, ...classified.fields, Status:"input started; execution not established" });
      return;
    }
    if (type.startsWith("session.tool.") && call && message) {
      const c = s.calls.get(callKey(message,call));
      if (!c) {
        // Actual 2.4.2 emits failed calls with executed=false even without a Tool Hook.
        // Only the matching Step proves ownership; do not guess a name or use the latest input.
        if (type === "session.tool.failed" && step) {
          await this.emit(e,step.owners,"Error",{ Call:call, Message:message, Status:"error", Executed:d.executed,
            "Tool identity":"unavailable", Error:d.executed === false ? safe(d.error) : undefined,
            Completeness:d.executed === false ? "failure before execution" : "tool identity unavailable; body excluded" });
        } else if (step) this.warn("tool-identity-unavailable");
        return;
      }
      const {category, fields:classificationFields} = classification(c.name,c.namespace), excluded = omitToolBody(c.name);
      const identity = { Tool:c.name, Call:call, Message:message, ...classificationFields };
      const body = d.content === undefined ? [] : toolOutput(c.name,{ content:d.content });
      const completeness = excluded ? "body excluded (read, skill, or opaque Code Mode wrapper)" : d.content === undefined ? "host content unavailable" : "host representation; completeness unknown";
      if (type === "session.tool.progress") {
        if (category === "Subagent") await this.bindChild(str(obj(d.metadata).sessionID),e.session,c.owners);
        await this.emit(e,c.owners,category,{ ...identity, Status:"progress", Executed:d.executed, "Progress metadata":excluded ? undefined : safe(d.metadata), Completeness:completeness },body);
        return;
      }
      if (type === "session.tool.called") await this.emit(e,c.owners,category,{ ...identity, Executed:d.executed, Input:toolInput(c.name,d.input) });
      else if (type === "session.tool.success" || type === "session.tool.failed") {
        if (category === "Subagent") await this.bindChild(str(obj(d.metadata).sessionID),e.session,c.owners);
        await this.emit(e,c.owners,category,{ ...identity, Status:type.endsWith("success") ? "success" : "error", Executed:d.executed, ...(category === "File Modified" && d.metadata !== undefined ? { "File result metadata":safe(d.metadata), "File observation basis":"host Tool result; change actor and diff completeness not established" } : {}), Error:excluded ? undefined : safe(d.error), Completeness:completeness },body);
      }
      return;
    }
    if (type === "permission.asked") {
      const source=obj(d.source), mid=str(source.messageID), cid=str(source.id), rid=str(d.id);
      const target=mid&&cid?s.calls.get(callKey(mid,cid))?.owners:undefined;
      if(target?.length&&rid) { s.permissions.set(rid,target); await this.emit(e,target,"Permission",{ ...pick(d,["id","action","resources","save","source","message"]) }); }
      return;
    }
    if (type === "permission.replied") {
      const rid=str(d.requestID), target=rid?s.permissions.get(rid):undefined;
      if(target?.length) await this.emit(e,target,"Permission",pick(d,["requestID","reply"]));
      return;
    }
    if (type === "form.created") {
      const form=obj(d.form), metadata=obj(form.metadata), tool=obj(metadata.tool), mid=str(tool.messageID), cid=str(tool.id), fid=str(form.id);
      const target=mid&&cid?s.calls.get(callKey(mid,cid))?.owners:undefined;
      // Only known question forms; never record independent credential forms.
      if(metadata.kind==="question"&&fid&&target?.length) { s.questions.set(fid,target); await this.emit(e,target,"Question",{ ID:fid, Title:form.title, Fields:safe(form.fields) }); }
      return;
    }
    if (type === "form.replied" || type === "form.cancelled") {
      const fid=str(d.id), target=fid?s.questions.get(fid):undefined;
      if(target?.length) await this.emit(e,target,"Question",{ ID:fid, Status:type.endsWith("replied")?"answered":"cancelled", Answer:safe(d.answer) });
      return;
    }
    if (type === "session.usage.updated") {
      // These are host Session totals, not additional per-Step or per-Prompt usage.
      if (owners.length) await this.emit(e,owners,"Step",{ "Usage scope":"session total (not additive)", ...pick(d,["cost","tokens"]) },[],"Statistics");
      return;
    }
    if (!owners.length && !step?.owners.length && type !== "session.shell.ended") return;
    let target = step?.owners ?? owners;
    if (type === "session.shell.started" || type === "session.shell.ended") {
      const sh = obj(d.shell), out = obj(d.output), shellID = str(sh.id);
      if (!shellID) { this.warn("shell-identity-unavailable"); return; }
      if (type === "session.shell.started") { if (target.length) s.shells.set(shellID,target); }
      else { target=s.shells.get(shellID)??[]; if(!target.length) { this.warn("shell-origin-unavailable"); return; } }
      const texts: string[] = typeof sh.command === "string" ? [sh.command] : [];
      let completeness = "unavailable";
      if (typeof out.output === "string") {
        let output = out.output;
        completeness = out.truncated === true || (typeof out.cursor === "number" && typeof out.size === "number" && out.cursor < out.size) ? "truncated" : "observed output";
        if (completeness === "truncated" && typeof sh.file === "string" && isAbsolute(sh.file) && typeof out.size === "number") {
          try { const file = await lstat(sh.file); if (file.isFile() && file.size === out.size) { const bytes = await readFile(sh.file); if (bytes.length === out.size && Buffer.from(bytes.toString("utf8"), "utf8").equals(bytes)) { output = bytes.toString("utf8"); completeness = "captured shell file"; } } } catch { /* preserve available event output */ }
        }
        texts.push(output);
      }
      await this.emit(e,target,"Shell",{ ...pick(sh,["id","cwd","shell","status","exit","signal","time"]), ...verification(sh.command), Completeness:completeness },texts); return;
    }
    if (type === "session.skill.activated") await this.emit(e,target,"Skill",pick(d,["name","id"]));
    else if (type === "session.retry.scheduled") await this.emit(e,target,"Retry",{ ...pick(d,["attempt","at","assistantMessageID"]), Error:safe(d.error) });
    else if (type.startsWith("session.compaction.")) await this.emit(e,target,"Compaction",{ ...pick(d,["reason","inputID","model","cost","tokens"]), Error:safe(d.error) });
    else if (type === "session.model.selected" || type === "session.agent.selected") await this.emit(e,target,"Model",pick(d,["model","agent","previous"]));

  }
  private async bindChild(id: string | undefined, parent: string, owners: Owners) {
    if (!id || !owners.length) return;
    let info; try { info = await this.scope.session(id); } catch { this.warn("subagent-origin-unverified"); return; }
    if (!info || info.parentID !== parent) { this.warn("subagent-origin-unverified"); return; }
    const child = this.session(id); child.parent = parent;
    const previous=child.childOwners??[];
    if (child.childAmbiguous || (previous.length && (union(previous,owners).length !== previous.length || previous.length !== owners.length))) {
      child.childAmbiguous = true;
      this.childrenWaiting.delete(id); this.childHooksWaiting.delete(id);
      this.warn("subagent-origin-ambiguous");
      return;
    }
    child.childOwners = owners;
    const waiting = this.childrenWaiting.get(id) ?? []; this.childrenWaiting.delete(id);
    for (const e of waiting) await this.host(e,true);
    const hooks = this.childHooksWaiting.get(id) ?? []; this.childHooksWaiting.delete(id);
    for (const o of hooks) await this.hook(o);
  }
  async hook(o: ExecutionObservation) {
    if (o.kind === "prompt") { if (typeof obj(o.prompt).text === "string") this.prompts.set(key(o.sessionID,o.messageID), obj(o.prompt).text as string); return; }
    if (!await this.scoped(o.sessionID)) return;
    const s = this.session(o.sessionID);
    if (s.invalidated || s.childAmbiguous) return;
    if (s.parent && !s.childOwners && !s.fork) { const waiting=this.childHooksWaiting.get(o.sessionID)??[]; waiting.push(o); this.childHooksWaiting.set(o.sessionID,waiting); return; }
    if (o.kind === "model.resolve") {
      const targets=executionOwners(s);
      if(targets.length) await this.write(targets,{ id:hookID(),section:"Timeline",category:"Model",fields:{Source:"model-resolution-hook", "Observed at":observed(), Agent:o.agent, "Request kind":o.requestKind, Candidate:safe(o.model)} });
      return;
    }
    if (o.kind === "idle") {
      const targets = executionOwners(s);
      s.background = list(o.background).length;
      if (targets.length) await this.write(targets,{ id:hookID(),section:"Statistics",fields:{Source:"idle-hook", "Observed at":observed(), "Background jobs":s.background, Background:safe(o.background)} });
      return;
    }
    const step=s.steps.get(o.messageID), ck=callKey(o.messageID,o.callID);
    let c=s.calls.get(ck);
    if (!c && !step) { const k=key(o.sessionID,o.messageID), waiting=this.pendingHooks.get(k)??[]; waiting.push(o); this.pendingHooks.set(k,waiting); return; }
    if (!c && step) { c={ owners:step.owners,name:o.tool,message:o.messageID,session:o.sessionID,namespace:await this.toolEvidence.namespace(o.tool) }; s.calls.set(ck,c); }
    if (!c) return;
    const {category,fields:classificationFields}=classification(o.tool,c.name===o.tool?c.namespace:undefined);
    const fields:Fields={ Source:"tool-hook", "Observed at":observed(), Session:o.sessionID, Message:o.messageID, Call:o.callID, Tool:o.tool, ...classificationFields, Agent:o.agent, CodeMode:o.codemode, Phase:o.kind, Input:toolInput(o.tool,o.input), Completeness:"observed hook representation; transformations may precede observation" };
    if (category === "Shell") Object.assign(fields, verification(obj(o.input).command));
    if (category === "File Modified") fields["File observation basis"] = "Tool Hook representation; change actor and diff completeness not established";
    const texts:string[]=[];
    if(o.kind==="tool.completed") {
      texts.push(...toolOutput(o.tool,o.result));
      if(category==="Subagent") await this.bindChild(str(obj(obj(o.result).output).sessionID)??str(obj(obj(o.result).metadata).sessionID),o.sessionID,c.owners);
      if(!omitToolBody(o.tool)) fields["Result metadata"]=safe(obj(o.result).metadata);
      else fields.Completeness = "body excluded (read, skill, or opaque Code Mode wrapper)";
      if(category==="Shell") {
        const output=obj(obj(o.result).output), shellID=str(output.shellID)??str(obj(obj(o.result).metadata).shellID);
        if(shellID) s.shells.set(shellID,c.owners);
        fields["Shell result"]=pick(output,["exitCode","signal","wallTimeSeconds","outputPath","shellID"]);
      }
    } else if(o.kind==="tool.error" && !omitToolBody(o.tool)) texts.push(textValue(o.error));
    await this.write(c.owners,{id:hookID(),section:"Timeline",category,fields,texts});
  }
  async close() {
    for (const [session, state] of this.sessions) {
      if (state.invalidated || state.childAmbiguous) continue;
      for (const [message, step] of state.steps) {
        for (const [ordinal, text] of step.pending) {
          await this.write(step.owners,{ id:hookID(), section:"Timeline", category:"Assistant", fields:{Source:"lifecycle-cleanup", Session:session, Message:message, Ordinal:ordinal, Completeness:"incomplete; execution outcome not observed"}, texts:[text] });
        }
        step.pending.clear();
      }
    }
    if(this.pendingHooks.size || this.childrenWaiting.size || this.childHooksWaiting.size) this.warn("unresolved-observations-at-shutdown");
    this.pendingHooks.clear(); this.childrenWaiting.clear(); this.childHooksWaiting.clear(); this.prompts.clear();
  }
}
