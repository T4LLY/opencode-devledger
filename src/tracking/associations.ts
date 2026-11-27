import { key, type RecordIdentity } from "../schema/record.js";
export type Owners = readonly RecordIdentity[];
export const union = (...sets: Owners[]): Owners => [...new Map(sets.flat().map(r => [key(r.session,r.message), r])).values()];
export interface StepState { owners: Owners; started: number; texts: Map<number, string>; pending: Map<number, string>; finish?: string; failed?: boolean }
export interface CallState { owners: Owners; name: string; namespace?: string; message: string; session: string }
export interface SessionState {
  accepted: Map<string, RecordIdentity>;
  synthetic: Map<string, string | undefined>;
  delivered: Owners;
  steps: Map<string, StepState>;
  calls: Map<string, CallState>;
  shells: Map<string, Owners>;
  questions: Map<string, Owners>;
  permissions: Map<string, Owners>;
  lastSequence?: number;
  childAmbiguous?: boolean;
  latestStep?: string;
  childOwners?: Owners;
  parent?: string;
  active: boolean;
  invalidated: boolean;
  lastCompleted: Owners;
  background?: number;
  executionStarted?: number;
  fork?: Record<string, unknown>;
}
export function createSession(): SessionState {
  return { accepted: new Map(), synthetic: new Map(), delivered: [], steps: new Map(), calls: new Map(), shells: new Map(), questions: new Map(), permissions: new Map(), active: false, invalidated: false, lastCompleted: [] };
}
export const executionOwners = (s: SessionState): Owners => s.invalidated ? [] : union(s.delivered, s.childOwners ?? []);
export const callKey = (message: string, call: string) => key(message, call);
