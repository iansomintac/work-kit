// Types for consumers of work-kit's contract (for example the Yunagi Hours service). The behaviour lives in
// lib/work.mjs and lib/driver.mjs; import those, do not re-implement them.
export type TaskState = 'todo' | 'doing' | 'review' | 'awaiting' | 'verified' | 'failed' | 'parked';
export interface Check { run?: string; expect?: string; accept?: string; human?: string }
export interface Acceptance extends Check { id: string }
export interface Requirement { id: string; must?: boolean; text: string; accept: Acceptance[]; gap?: boolean }
export interface Evidence { at: string; by: string; commit: string | null; check: string | null; ok: boolean; exit?: number; out_sha256?: string; tail?: string; scope_violation?: string[]; human?: boolean }
export interface Task {
  id: string; title: string; detail?: string; traces?: string[]; prereq_for?: string[]; why?: string; depends?: string[];
  needs?: string[]; files?: string[]; review?: boolean; verify: Check; state?: TaskState; attempts?: number;
  builder?: string; pin?: string; reopened?: number; last_failure?: string | null; evidence?: Evidence[]; reviews?: { at: string; by: string; pass: boolean; note: string }[];
}
export interface Work {
  schema: 'work-kit/work@1'; id: string; intent: string; tier: 'standard' | 'complex'; status: 'active' | 'done' | 'abandoned';
  owner: string; base: string | null; auto?: boolean;
  asks: { id: string; text: string; covered_by?: string[]; excluded?: string }[];
  requirements: Requirement[]; approval: { by: string; at: string; hash: string } | null; tasks: Task[];
  decisions: { id: string; question: string; kind: string; choice: unknown; by?: string; at?: string; why?: string }[];
  human_checks?: { id: string; by: string; at: string }[];
  costs: { at: string; task: string | null; usd: number | null; tokens: number | null; by: string }[];
  reconciliations: { at: string; commit: string | null; ok: boolean; failing: string[]; unfinished: string[]; results: unknown[] }[];
  budget: { max_attempts: number; max_cost_usd: number | null; max_iterations: number };
  scope: { allow: string[] }; authority: { owner_only: string[]; delegates?: string[]; agent_may?: string[] };
  log: { at: string; event: string; task?: string; by?: string; note?: string }[];
  /** acceptance id -> hash of its check, fixed when work starts; Task.pin does the same per task */
  pins?: Record<string, string>;
}
export type NextAction =
  | { action: 'start' | 'resume' | 'review'; task: string; reason: string }
  | { action: 'reconcile' | 'done'; reason: string }
  | { action: 'gap'; reason: string; failing: string[] }
  | { action: 'fix-plan'; reason: string; errors: { code: string; msg: string }[] }
  | { action: 'approve-requirements'; reason: string; owner_only: boolean }
  | { action: 'decide'; reason: string; decisions: string[] }
  | { action: 'ask-owner'; reason: string; decisions: string[]; tasks: string[]; acceptance?: string[] }
  | { action: 'stop'; reason: string; tasks?: string[]; failing?: string[] };
export type Role = 'builder' | 'reviewer' | 'planner';
/** Start one fresh agent with `prompt` and `env` (WK_ID, WK_TASK, WK_ROLE, WK_ACTOR); resolve when it ends. */
export type RunAgent = (role: Role, prompt: string, env: Record<string, string>) => Promise<unknown>;
export declare function drive(o: { root: string; id: string; runAgent: RunAgent; log?: (line: string) => void }): Promise<{ code: 0 | 2 | 3; last: NextAction }>;
