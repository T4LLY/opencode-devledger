import { relative } from "node:path";
import type { ExecutionObservation, ObservationLocation, SessionInspector } from "@t4lly/opencode-version-adapter";
import type { Entry, RecordIdentity } from "../schema/record.js";
import { digest, key } from "../schema/record.js";
import { type HostEvent, conversationTool, conversationObservation, responseTexts } from "../normalizer/events.js";
import { obj, pick, str, questionTexts, answerTexts } from "../normalizer/values.js";
import { Journal } from "../storage/journal.js";
import { resolveJournalRoot } from "../storage/project.js";
import { Scope } from "./scope.js";
import { callKey, createSession, executionOwners, union, type Owners, type SessionState, type CallState, type StepState } from "./associations.js";

function agentName(value: unknown): string {
  const name = typeof value === "string" ? value.trim().replace(/[^\p{L}\p{N}_.:-]+/gu, "_") : "";
  return name || "Subagent";
}
function speaker(s: SessionState, agent?: string): string {
  return s.parent && !s.fork ? agent ? `Subagent (${agentName(agent)})` : "Subagent" : "Assistant";
}

type ChildObservation = { event: HostEvent } | { observation: ExecutionObservation };

export class Recorder {
  private sessions = new Map<string, SessionState>();
  private prompts = new Map<string, string>();
  private seen = new Set<string>();
  private pendingHooks = new Map<string, ExecutionObservation[]>();
  private childrenWaiting = new Map<string, ChildObservation[]>();
  private projectState?: { root: string; journal: Journal };
  private scope: Scope;
  constructor(private readonly location: ObservationLocation, inspector: SessionInspector, private readonly warn: (code: string) => void) {
    this.scope = new Scope(location, inspector);
  }
  private async project() {
    if (!this.projectState) {
      const root = await resolveJournalRoot(this.location.directory, this.location.projectDirectory);
      if (relative(root, this.location.projectDirectory) !== "") this.warn("journal-root-corrected");
      this.projectState = { root, journal: new Journal(root) };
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
    if (!entry.texts.length) return;
    if (!owners.length) { this.warn("unresolved-attribution"); return; }
    for (const r of owners) {
      try { await (await this.project()).journal.write(r, entry); }
      catch { this.warn("journal-write-failed"); }
    }
  }
  private async emit(e: HostEvent, owners: Owners, speaker: string, texts: string[], suffix = "") {
    return this.write(owners, { id: e.id + suffix, at: e.created, speaker, texts });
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
        await this.emit(e, targets, `${agentName(metadata.agent)} → Assistant`, typeof payload.text === "string" ? [payload.text] : []);
      } else if (metadata.source === "subagent") this.warn("subagent-notification-origin-unavailable");
      return;
    }
    if (item.type !== "user" || typeof payload.text !== "string") return;
    if (!await this.scoped(e.session)) return;
    if (s.parent && !s.fork) { this.prompts.delete(key(e.session,id)); return; } // internal child prompt, not a new user record
    const r: RecordIdentity = { session: e.session, message: id, created: e.created };
    const original = this.prompts.get(key(e.session,id)); this.prompts.delete(key(e.session,id));
    // Repeated acceptance in this recorder cannot claim a new record.
    if (s.accepted.has(id)) return;
    try {
      const journal = (await this.project()).journal;
      const changed = original !== undefined && original !== payload.text;
      if (!await journal.write(r, { id: e.id, at: e.created, speaker: "User", texts: [changed ? original : payload.text] }, true)) {
        this.warn("existing-journal-not-resumed"); return;
      }
      if (changed) await journal.write(r, { id: `${e.id}:accepted`, at: e.created, speaker: "User (accepted)", texts: [payload.text] });
      s.accepted.set(id, r);
    } catch { this.warn("journal-create-failed"); }
  }
  async host(e: HostEvent, replay = false): Promise<void> {
    if (!replay) {
      if (this.seen.has(e.id)) return;
      if (e.type === "session.moved" && this.sessions.has(e.session)) {
        this.seen.add(e.id);
        const moved = this.sessions.get(e.session)!;
        this.invalidate(e.session, moved);
        this.warn("session-moved-attribution-unavailable");
        return;
      }
      // Location-less events are global too; require verified session ownership.
      if (e.location && !await this.scope.event(e.session, e.location)) return;
      // A located event establishes the directory, not whether this is a child.
      // Inspect a previously unknown session before processing its first event.
      if ((!e.location || (!this.sessions.has(e.session) && e.type !== "session.created")) && !await this.scoped(e.session)) return;
      this.seen.add(e.id);
    }
    const d = e.data, s = this.session(e.session), type = e.type;
    if (!replay && typeof e.durable.seq === "number" && Number.isFinite(e.durable.seq)) {
      const aggregate = str(e.durable.aggregateID) ?? e.session;
      const previous = s.lastSequences.get(aggregate);
      if (previous !== undefined && e.durable.seq < previous && /^(session\.(inbox|execution|step\.started|moved|forked|created))/.test(type)) {
        this.warn("out-of-order-state-event");
        // Acceptance creates a record, not execution ownership. A late user
        // acceptance must still be preserved, without replaying stale delivery.
        if (type !== "session.inbox.enqueued" || obj(d.item).type !== "user") return;
      }
      s.lastSequences.set(aggregate, Math.max(previous ?? -1,e.durable.seq));
    }
    if (type === "session.created") { s.parent = str(d.parentID); return; }
    if (type === "session.forked") { s.fork = pick(d,["parentID","boundary"]); return; }
    if (type === "session.moved") { this.invalidate(e.session, s); this.warn("session-moved-attribution-unavailable"); return; }
    if (s.invalidated || s.childAmbiguous) return;
    if (type === "session.inbox.enqueued") { await this.accept(e,s); return; }
    if (s.parent && !s.childOwners && !s.fork) {
      // Child can emit events before its parent call's progress or terminal result arrives.
      const waiting = this.childrenWaiting.get(e.session) ?? [];
      waiting.push({ event: e }); this.childrenWaiting.set(e.session,waiting); return;
    }
    const inbox = str(d.inboxID), message = str(d.assistantMessageID), call = str(d.id);
    const owners = executionOwners(s);
    const step = message ? s.steps.get(message) : undefined;
    if (type === "session.inbox.delivered" || type === "session.inbox.cancelled" || type === "session.inbox.delivery.changed") {
      if (inbox && s.synthetic.has(inbox)) {
        const childID = s.synthetic.get(inbox);
        // Recheck at delivery: a child may have been reused or invalidated
        // since enqueue. Never infer an origin from the current prompt.
        const targets = this.notificationOwners(e.session, childID);
        if (targets.length && type.endsWith("delivered")) s.delivered = union(s.delivered, targets);
        else if (childID && !targets.length) this.warn("subagent-notification-origin-unavailable");
        if (!type.endsWith("changed")) s.synthetic.delete(inbox);
        return;
      }
      const r = inbox ? s.accepted.get(inbox) : undefined;
      if (r && type.endsWith("delivered")) s.delivered = union(s.delivered,[r]);
      else if (r && type.endsWith("cancelled")) s.accepted.delete(inbox!);
      else if (!r && type.endsWith("delivered") && (!s.parent || s.fork)) this.warn("record-resume-unavailable");
      return;
    }
    if (type === "session.execution.started") return;
    if (type === "session.step.started" && message) {
      if (!owners.length) { if (s.accepted.size || s.parent) this.warn("step-origin-unavailable"); return; }
      s.steps.set(message,{ owners, pending: new Map(), completed: new Set(), agent: str(d.agent) });
      const pending = this.pendingHooks.get(key(e.session,message)) ?? []; this.pendingHooks.delete(key(e.session,message));
      for (const observation of pending) await this.hook(observation);
      return;
    }
    if (type === "session.text.delta" && step && typeof d.delta === "string" && typeof d.ordinal === "number") {
      if (!step.completed.has(d.ordinal)) step.pending.set(d.ordinal,(step.pending.get(d.ordinal) ?? "") + d.delta);
      return;
    }
    if (type === "session.text.ended" && step && typeof d.text === "string" && typeof d.ordinal === "number") {
      if (step.completed.has(d.ordinal)) return;
      step.pending.delete(d.ordinal); step.completed.add(d.ordinal);
      // Public text is recorded once; no separate final-response copy or statistics.
      await this.emit(e,step.owners,speaker(s,step.agent),[d.text]); return;
    }
    if (type === "session.step.failed") {
      if (step && message) await this.flushStep(e.session,s,message,step,e.created);
      return;
    }
    if (type === "session.step.ended") return;
    if (type.startsWith("session.execution.")) {
      await this.flushPending(e.session,s,e.created);
      s.delivered = [];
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
      if (type === "session.tool.called") await this.subagentRequest(c,call,d.input,e.created);
      if (type === "session.tool.progress" || type === "session.tool.success") {
        const meta=obj(d.metadata);
        await this.bindChild(str(meta.sessionID),e.session,c.owners);
        if (type === "session.tool.success" && meta.status !== "running" && !(c.backgroundReturn && meta.status === undefined)) await this.subagentResponse(c,call,responseTexts(d.content),e.created);
      }
      return;
    }
    if (type === "form.created") {
      const form=obj(d.form), metadata=obj(form.metadata), tool=obj(metadata.tool), mid=str(tool.messageID), cid=str(tool.id), fid=str(form.id);
      const questionCall=mid&&cid?s.calls.get(callKey(mid,cid)):undefined;
      const target=questionCall && conversationTool(questionCall.name)==="Question" ? questionCall.owners : undefined;
      // Only known question forms; never record independent credential forms.
      if(metadata.kind==="question"&&fid&&target?.length) {
        s.questions.set(fid,target);
        await this.emit(e,target,"Assistant → User",questionTexts(form));
      }
      return;
    }
    if (type === "form.replied" || type === "form.cancelled") {
      const fid=str(d.id), target=fid?s.questions.get(fid):undefined;
      if(target?.length && type.endsWith("replied")) await this.emit(e,target,"User → Assistant",answerTexts(d.answer));
      if (fid) s.questions.delete(fid);
      return;
    }
  }
  private async subagentRequest(c: CallState, call: string, input: unknown, at: number) {
    const value=obj(input), prompt=str(value.prompt);
    c.agent ??= str(value.agent);
    if (prompt === undefined) return;
    await this.write(c.owners,{id:`subagent:request:${key(c.session,c.message,call,digest(prompt))}`,at,speaker:`Assistant → ${agentName(c.agent)}`,texts:[prompt]});
  }
  private async subagentResponse(c: CallState, call: string, texts: string[], at: number) {
    if (!texts.length) return;
    await this.write(c.owners,{id:`subagent:response:${key(c.session,c.message,call,digest(JSON.stringify(texts)))}`,at,speaker:`${agentName(c.agent)} → Assistant`,texts});
  }
  private invalidate(id: string, state: SessionState) {
    state.invalidated = true; state.delivered = []; state.steps.clear(); state.calls.clear();
    state.questions.clear(); state.synthetic.clear();
    this.childrenWaiting.delete(id);
  }
  private async bindChild(id: string | undefined, parent: string, owners: Owners) {
    if (!id || !owners.length) return;
    let info; try { info = await this.scope.session(id); } catch { this.warn("subagent-origin-unverified"); return; }
    if (!info || info.parentID !== parent) { this.warn("subagent-origin-unverified"); return; }
    const child = this.session(id);
    if (child.invalidated) return;
    child.parent = parent;
    const previous=child.childOwners??[];
    if (child.childAmbiguous || (previous.length && (union(previous,owners).length !== previous.length || previous.length !== owners.length))) {
      child.childAmbiguous = true;
      this.childrenWaiting.delete(id);
      this.warn("subagent-origin-ambiguous");
      return;
    }
    child.childOwners = owners;
    const waiting = this.childrenWaiting.get(id) ?? []; this.childrenWaiting.delete(id);
    for (const item of waiting) {
      if ("event" in item) await this.host(item.event,true);
      else await this.hook(item.observation);
    }
  }
  async hook(o: ExecutionObservation) {
    if (!conversationObservation(o)) return;
    if (o.kind === "prompt") { if (typeof obj(o.prompt).text === "string") this.prompts.set(key(o.sessionID,o.messageID), obj(o.prompt).text as string); return; }
    if (!await this.scoped(o.sessionID)) return;
    const s = this.session(o.sessionID);
    if (s.invalidated || s.childAmbiguous) return;
    if (s.parent && !s.childOwners && !s.fork) { const waiting=this.childrenWaiting.get(o.sessionID)??[]; waiting.push({ observation: o }); this.childrenWaiting.set(o.sessionID,waiting); return; }
    if (o.kind === "model.resolve" || o.kind === "idle") return;
    const step=s.steps.get(o.messageID), ck=callKey(o.messageID,o.callID);
    let c=s.calls.get(ck);
    if (!c && !step) { const k=key(o.sessionID,o.messageID), waiting=this.pendingHooks.get(k)??[]; waiting.push(o); this.pendingHooks.set(k,waiting); return; }
    if (!c && step) { c={ owners:step.owners,name:o.tool,message:o.messageID,session:o.sessionID }; s.calls.set(ck,c); }
    if (!c || c.name!==o.tool || conversationTool(o.tool)!=="Subagent") return;
    const at=Date.now();
    await this.subagentRequest(c,o.callID,o.input,at);
    if (o.kind === "tool.completed") {
      const result=obj(o.result), output=obj(result.output), meta=obj(result.metadata);
      await this.bindChild(str(output.sessionID)??str(meta.sessionID),o.sessionID,c.owners);
      if (output.status === "running" || meta.status === "running") c.backgroundReturn = true;
      else await this.subagentResponse(c,o.callID,responseTexts(result.content ?? result.output),at);
    }
  }
  private async flushStep(session: string, state: SessionState, message: string, step: StepState, at: number) {
    for (const [ordinal, text] of step.pending) {
      await this.write(step.owners,{ id:`partial:${key(session,message,String(ordinal))}`, at, speaker:`${speaker(state,step.agent)} (incomplete)`, texts:[text] });
    }
    step.pending.clear();
  }
  private async flushPending(session: string, state: SessionState, at: number) {
    for (const [message, step] of state.steps) await this.flushStep(session,state,message,step,at);
  }
  async close() {
    for (const [session, state] of this.sessions) {
      if (state.invalidated || state.childAmbiguous) continue;
      await this.flushPending(session,state,Date.now());
    }
    if(this.pendingHooks.size || this.childrenWaiting.size) this.warn("unresolved-observations-at-shutdown");
    this.pendingHooks.clear(); this.childrenWaiting.clear(); this.prompts.clear();
  }
}
