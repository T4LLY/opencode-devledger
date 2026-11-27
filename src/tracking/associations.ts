import { key, type Fields, type RecordIdentity } from "../schema/record.js";
export type Owners = readonly RecordIdentity[];
export const union = (...sets: Owners[]): Owners => [...new Map(sets.flat().map(r => [key(r.session,r.message), r])).values()];
export interface StepState { owners: Owners; started: number; texts: Map<number, string>; pending: Map<number, string>; model: Fields; finish?: string; failed?: boolean }
export interface CallState { owners: Owners; name: string; backgroundReturn?: boolean; message: string; session: string }
export interface SessionState {
  accepted: Map<string, RecordIdentity>;
  synthetic: Map<string, string | undefined>;
  delivered: Owners;
  steps: Map<string, StepState>;
  calls: Map<string, CallState>;
  questions: Map<string, Owners>;
  lastSequence?: number;
  childAmbiguous?: boolean;
  latestStep?: string;
  childOwners?: Owners;
  parent?: string;
  invalidated: boolean;
  executionStarted?: number;
  fork?: Record<string, unknown>;
}
export function createSession(): SessionState {
  return { accepted: new Map(), synthetic: new Map(), delivered: [], steps: new Map(), calls: new Map(), questions: new Map(), invalidated: false };
}
export const executionOwners = (s: SessionState): Owners => s.invalidated ? [] : union(s.delivered, s.childOwners ?? []);
export const callKey = (message: string, call: string) => key(message, call);
