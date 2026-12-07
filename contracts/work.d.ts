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
  builder?: string; pin?: string; reopened?: number; run?: { by: string; at: string }; interrupted?: number;
  /** set when the task's requirement already passed every acceptance check without it: the plan must drop or change it */
  unneeded?: { at: string; passing: string[] };
  /** how many times it was found not needed; the second time it is parked for the owner */
  not_needed?: number;
  /** the task's check as it stood before any work: failing, at this commit */
  red?: { at: string; commit: string | null; exit: number | null; ok: false }; last_failure?: string | null; evidence?: Evidence[]; reviews?: { at: string; by: string; pass: boolean; note: string }[];
}
export interface Work {
  schema: 'work-kit/work@1'; id: string; intent: string; tier: 'standard' | 'complex'; status: 'active' | 'done' | 'abandoned';
  owner: string; base: string | null; auto?: boolean;
  asks: { id: string; text: string; covered_by?: string[]; excluded?: string }[];
  requirements: Requirement[]; approval: { by: string; at: string; hash: string } | null; tasks: Task[];
  /** who last proposed the plan (complex work: the plan's reviewer must be someone else) */
  planner?: string;
  /** complex work: the last independent review of the plan; `reviewed` maps a task id to the hash of its definition as reviewed */
  plan_review?: { by: string; at: string; pass: boolean; findings: string[]; hash: string; reviewed: Record<string, string>; requirements?: string | null } | null;
  decisions: { id: string; question: string; kind: string; choice: unknown; by?: string; at?: string; why?: string }[];
  human_checks?: { id: string; by: string; at: string }[];
  costs: { at: string; task: string | null; usd: number | null; tokens: number | null; by: string }[];
  reconciliations: { at: string; commit: string | null; ok: boolean; failing: string[]; unfinished: string[]; results: unknown[] }[];
  budget: { max_attempts: number; max_cost_usd: number | null; max_iterations: number };
  scope: { allow: string[]; protect?: string[] }; authority: { owner_only: string[]; delegates?: string[]; agent_may?: string[] };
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
  | { action: 'review-plan'; reason: string; tasks: string[] }
  | { action: 'decide'; reason: string; decisions: string[] }
  | { action: 'ask-owner'; reason: string; decisions: string[]; tasks: string[]; acceptance?: string[] }
  | { action: 'stop'; reason: string; tasks?: string[]; failing?: string[] };
export type Role = 'builder' | 'reviewer' | 'planner' | 'plan-reviewer';
/**
 * Start one fresh agent in `at.cwd` (the checkout, or a task's own worktree when running in parallel) with `prompt`
 * and `env` (WK_ID, WK_TASK, WK_ROLE, WK_ACTOR, WK_ROOT, and for every role but the builder WK_OUT: the file the
 * agent writes its result to as JSON, which the loop validates and records; agents never write state); resolve when it ends. Resolve to `{cost_usd}` to have the
 * spend recorded against the budget; anything else is ignored. `failed` (a short reason) says the agent itself ended in error; if it changed
 * nothing, that is not counted against the task. Reject only when the agent could not be started at all:
 * the run then stops and nothing is counted against the task.
 */
export type RunAgent = (role: Role, prompt: string, env: Record<string, string>, at: { cwd: string }) => Promise<{ cost_usd?: number | null; failed?: string } | unknown>;
/** How checks and the loop's own git run: a clean environment and, in separate-user mode, the worker's ids. */
export interface Exec { env?: Record<string, string>; uid?: number; gid?: number }
export interface DriveOptions {
  root: string; id: string; runAgent: RunAgent; log?: (line: string) => void;
  /** builders at once (default 1); above 1 each task gets its own git worktree */
  parallel?: number;
  /** false = shadow mode: report what would run and what is unmet, change nothing */
  dispatch?: boolean;
  exec?: Exec | null;
  /** commit the state file after each step (default true) */
  commit?: boolean;
  /** also push the branch after each step (default false); the default branch is never pushed */
  push?: boolean;
  /** called once the run lock is held: stop agents a killed driver left running, return how many */
  reap?: (() => number) | null;
  /** first wait after an agent fails without changing anything (default 10000 ms, doubling, at most 5 min) */
  retryWaitMs?: number;
}
/** code: 0 done, 2 the owner must act, 3 stopped (parked, budget, stuck), 4 another driver holds this initiative. */
export declare function drive(o: DriveOptions): Promise<{ code: 0 | 2 | 3 | 4; last: NextAction | { action: 'shadow'; would: NextAction; unmet: string[] | null } }>;
/** lib/work.mjs: a locked read-modify-write of .work/<id>.json. Use it for every change made outside drive(). */
export declare function update<T>(root: string, id: string, fn: (work: Work) => T, o?: { waitMs?: number }): T;
/** lib/work.mjs: the allowlisted environment for agents and checks. */
export declare function workerEnv(pass?: string[], base?: Record<string, string | undefined>): Record<string, string>;
