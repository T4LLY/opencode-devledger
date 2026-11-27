import { randomUUID } from "node:crypto";
import { relative } from "node:path";
import type { ExecutionObservation, ObservationLocation, SessionInspector } from "@t4lly/opencode-version-adapter";
import type { Entry, Fields, RecordIdentity, Category } from "../schema/record.js";
import { digest, key } from "../schema/record.js";
import { eventFields, type HostEvent, conversationTool, conversationObservation, responseTexts } from "../normalizer/events.js";
import { fileRef, list, obj, pick, safe, str } from "../normalizer/values.js";
import { Journal } from "../storage/journal.js";
import { resolveJournalRoot } from "../storage/project.js";
import { Scope } from "./scope.js";
import { callKey, createSession, executionOwners, union, type Owners, type SessionState, type CallState } from "./associations.js";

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
  constructor(private readonly location: ObservationLocation, inspector: SessionInspector, private readonly warn: (code: string) => void) {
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
        await this.emit(e, targets, "Subagent", { Child: childID, State: metadata.state, Agent: metadata.agent, Direction:"Notification", "Notification ID": id }, typeof payload.text === "string" ? [payload.text] : []);
      } else if (metadata.source === "subagent") this.warn("subagent-notification-origin-unavailable");
      return;
    }
    if (item.type !== "user" || typeof payload.text !== "string") return;
    if (!await this.scoped(e.session)) return;
    if (s.parent && !s.fork) { this.prompts.delete(key(e.session,id)); return; } // internal child prompt, not a new user record
    const r: RecordIdentity = { session: e.session, message: id, created: e.created };
    const original = this.prompts.get(key(e.session,id)); this.prompts.delete(key(e.session,id));
    const fields = { ...eventFields(e), Delivery: item.delivery, "Observation coverage":"live observations only; downtime not replayed", "Input source": original === undefined ? "accepted; pre-hook original unavailable" : "accepted and hook-observed", Attachments: list(payload.files).map(fileRef), Agents: list(payload.agents).map(a => pick(a,["name","mention"])), Fork: s.fork };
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
        moved.invalidated = true; moved.delivered = []; moved.steps.clear(); moved.calls.clear();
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
      s.latestStep = undefined; s.executionStarted = e.created;
      return;
    }
    if (type === "session.step.started" && message) {
      if (!owners.length) { if (s.accepted.size || s.parent) this.warn("step-origin-unavailable"); return; }
      s.steps.set(message,{ owners, started: typeof d.started === "number" ? d.started : e.created, texts: new Map(), pending: new Map(), model: pick(d,["agent","model"]) }); s.latestStep = message;
      const pending = this.pendingHooks.get(key(e.session,message)) ?? []; this.pendingHooks.delete(key(e.session,message));
      for (const observation of pending) await this.hook(observation);
      return;
    }
    if (type === "session.text.delta" && step && typeof d.delta === "string" && typeof d.ordinal === "number") {
      step.pending.set(d.ordinal,(step.pending.get(d.ordinal) ?? "") + d.delta); return;
    }
    if (type === "session.text.ended" && step && typeof d.text === "string" && typeof d.ordinal === "number") {
      step.pending.delete(d.ordinal); step.texts.set(d.ordinal,d.text);
      await this.emit(e,step.owners,s.parent && !s.fork ? "Subagent" : "Assistant",{ Message: message, Ordinal: d.ordinal, Completeness: "ended", ...(s.parent && !s.fork ? { Direction:"Response", Parent:s.parent } : {}) },[d.text]); return;
    }
    if (type === "session.step.ended" || type === "session.step.failed") {
      if (!step) return;
      step.finish = str(d.finish); step.failed = type.endsWith("failed");
      const texts = !step.failed && step.finish === "stop" ? [...step.texts].sort(([a],[b])=>a-b).map(([,text])=>text) : [];
      // A later Step may start before Execution termination. Preserve the
      // candidate with this Step's frozen owners, not the latest input.
      if (texts.length && (!s.parent || s.fork)) await this.emit(e,step.owners,"Assistant",{ Classification:"terminal-response-candidate (Step stop; execution outcome separate)", Message:message },texts,"Result",":result");
      await this.emit(e,step.owners,"Step",{ Message:message, ...step.model, ...pick(d,["finish","cost","tokens"]), Duration:e.created-step.started, ...(step.failed ? { Status:"failed" } : {}) },[],"Statistics");
      return;
    }
    if (type.startsWith("session.execution.") && type !== "session.execution.started") {
      const terminal = s.latestStep && s.steps.get(s.latestStep);
      const outcome = type.split(".").at(-1);
      const targets = union(owners,terminal ? terminal.owners : []);
      for (const [mid, st] of s.steps) {
        if (!st.pending.size) continue;
        for (const [ordinal, text] of st.pending) await this.emit(e,st.owners,s.parent && !s.fork ? "Subagent" : "Assistant",{ Message: mid, Ordinal: ordinal, Completeness: "incomplete", ...(s.parent && !s.fork ? { Direction:"Response", Parent:s.parent } : {}) },[text],"Timeline",`:partial:${mid}:${ordinal}`);
        st.pending.clear();
      }
      if (outcome === "succeeded" && (!s.parent || s.fork) && (!terminal || terminal.failed || terminal.finish !== "stop" || !terminal.texts.size) && targets.length) await this.emit(e,targets,"Assistant",{Classification:"unavailable"},[],"Result",":result-unavailable");
      if (targets.length) await this.emit(e,targets,"Execution",{ "Execution status": outcome, Duration: s.executionStarted === undefined ? undefined : e.created - s.executionStarted },[],"Statistics");
      s.delivered = []; s.latestStep = undefined; s.executionStarted = undefined;
      return;
    }
    if (type === "session.tool.input.started" && step && call && typeof d.name === "string") {
      if (conversationTool(d.name)) {
        const ck=callKey(message!,call);
        if (!s.calls.has(ck)) s.calls.set(ck,{ owners:step.owners, name:d.name, message:message!, session:e.session });
      }
      return;
    }
    if (type.startsWith("session.tool.") && call && message) {
      const c=s.calls.get(callKey(message,call));
      if (!c || conversationTool(c.name) !== "Subagent") return;
      if (type === "session.tool.called") await this.subagentRequest(c,call,d.input,eventFields(e));
      if (type === "session.tool.progress" || type === "session.tool.success") {
        const meta=obj(d.metadata);
        await this.bindChild(str(meta.sessionID),e.session,c.owners);
        if (type === "session.tool.success" && meta.status !== "running" && !(c.backgroundReturn && meta.status === undefined)) await this.subagentResponse(c,call,responseTexts(d.content),eventFields(e));
      }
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
  }
  private async subagentRequest(c: CallState, call: string, input: unknown, observation: Fields) {
    const value=obj(input), prompt=str(value.prompt);
    if (prompt === undefined) return;
    await this.write(c.owners,{id:`subagent:request:${key(c.session,c.message,call,digest(prompt))}`,section:"Timeline",category:"Subagent",fields:{...observation,Session:c.session,Message:c.message,Call:call,Direction:"Request",...pick(value,["agent","model"])},texts:[prompt]});
  }
  private async subagentResponse(c: CallState, call: string, texts: string[], observation: Fields) {
    if (!texts.length) return;
    await this.write(c.owners,{id:`subagent:response:${key(c.session,c.message,call,digest(JSON.stringify(texts)))}`,section:"Timeline",category:"Subagent",fields:{...observation,Session:c.session,Message:c.message,Call:call,Direction:"Response",Completeness:"observed return text"},texts});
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
    if (!conversationObservation(o)) return;
    if (o.kind === "prompt") { if (typeof obj(o.prompt).text === "string") this.prompts.set(key(o.sessionID,o.messageID), obj(o.prompt).text as string); return; }
    if (!await this.scoped(o.sessionID)) return;
    const s = this.session(o.sessionID);
    if (s.invalidated || s.childAmbiguous) return;
    if (s.parent && !s.childOwners && !s.fork) { const waiting=this.childHooksWaiting.get(o.sessionID)??[]; waiting.push(o); this.childHooksWaiting.set(o.sessionID,waiting); return; }
    if (o.kind === "model.resolve" || o.kind === "idle") return;
    const step=s.steps.get(o.messageID), ck=callKey(o.messageID,o.callID);
    let c=s.calls.get(ck);
    if (!c && !step) { const k=key(o.sessionID,o.messageID), waiting=this.pendingHooks.get(k)??[]; waiting.push(o); this.pendingHooks.set(k,waiting); return; }
    if (!c && step) { c={ owners:step.owners,name:o.tool,message:o.messageID,session:o.sessionID }; s.calls.set(ck,c); }
    if (!c || c.name!==o.tool || conversationTool(o.tool)!=="Subagent") return;
    const observation={Source:"tool-hook", "Observed at":new Date().toISOString()};
    await this.subagentRequest(c,o.callID,o.input,observation);
    if (o.kind === "tool.completed") {
      const result=obj(o.result), output=obj(result.output), meta=obj(result.metadata);
      await this.bindChild(str(output.sessionID)??str(meta.sessionID),o.sessionID,c.owners);
      if (output.status === "running" || meta.status === "running") c.backgroundReturn = true;
      else await this.subagentResponse(c,o.callID,responseTexts(result.content ?? result.output),observation);
    }
  }
  async close() {
    for (const [session, state] of this.sessions) {
      if (state.invalidated || state.childAmbiguous) continue;
      for (const [message, step] of state.steps) {
        for (const [ordinal, text] of step.pending) {
          await this.write(step.owners,{ id:hookID(), section:"Timeline", category:state.parent && !state.fork ? "Subagent" : "Assistant", fields:{Source:"lifecycle-cleanup", Session:session, Message:message, Ordinal:ordinal, Completeness:"incomplete; execution outcome not observed", ...(state.parent && !state.fork ? { Direction:"Response", Parent:state.parent } : {}) }, texts:[text] });
        }
        step.pending.clear();
      }
    }
    if(this.pendingHooks.size || this.childrenWaiting.size || this.childHooksWaiting.size) this.warn("unresolved-observations-at-shutdown");
    this.pendingHooks.clear(); this.childrenWaiting.clear(); this.childHooksWaiting.clear(); this.prompts.clear();
  }
}
