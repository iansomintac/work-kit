// work-kit core: the execution and verification contract (schema work-kit/work@1).
//
// One JSON file per initiative, committed with the work: .work/<id>.json. Anything that drives work (a Claude Code
// session, a Codex session, the `wk run` loop, the Yunagi Hours service) reads and changes it only through these
// functions, so every driver enforces the same rules:
//   traceability (every task traces to a requirement or is a declared prerequisite of one that does),
//   coverage (every must requirement has an acceptance check and a path to meet it),
//   dependency order (a task starts only when what it depends on is verified),
//   independent verification (state changes to verified only from a check this code ran, never from a claim),
//   protected completion (the initiative is done only when every must requirement's acceptance passes),
//   recovery (a task left `doing` by a dead session is resumed first),
//   budget and scope (attempts, spend, files outside scope), and delegated decisions (owner-only questions stop work).
// Node built-ins only. Pure functions take and return plain objects; the few that touch git, the shell or the disk
// say so in their names or options.

import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

export const SCHEMA = 'work-kit/work@1';
export const TIERS = ['standard', 'complex'];
export const TASK_STATES = ['todo', 'doing', 'review', 'awaiting', 'verified', 'failed', 'parked'];
export const DEFAULT_BUDGET = { max_attempts: 2, max_cost_usd: null, max_iterations: 40 };
export const OWNER_ONLY_DEFAULT = ['spend', 'deploy', 'publish', 'merge-default-branch', 'delete', 'look', 'scope', 'permissions'];

const now = () => new Date().toISOString();
const sha = (s) => createHash('sha256').update(String(s)).digest('hex');
const stable = (v) => JSON.stringify(v, (k, x) => (x && typeof x === 'object' && !Array.isArray(x) ? Object.fromEntries(Object.keys(x).sort().map((key) => [key, x[key]])) : x));

// ---- files ----------------------------------------------------------------------------------------------------------

export function gitRoot(cwd = process.cwd()) {
  const r = spawnSync('git', ['rev-parse', '--show-toplevel'], { cwd, encoding: 'utf8' });
  if (r.status === 0) return r.stdout.trim();
  // git refused (no repository, or one it will not trust for this user): look for the checkout's top folder by hand.
  for (let d = cwd; ; d = dirname(d)) {
    if (existsSync(join(d, '.git'))) return d;
    if (dirname(d) === d) return cwd;
  }
}
export const workDir = (root) => join(root, '.work');
export const workPath = (root, id) => join(workDir(root), `${id}.json`);

export function listWork(root) {
  const dir = workDir(root);
  if (!existsSync(dir)) return [];
  return readdirSync(dir).filter((f) => f.endsWith('.json')).map((f) => f.slice(0, -5)).sort();
}

export function loadWork(root, id) {
  return JSON.parse(readFileSync(workPath(root, id), 'utf8'));
}

/** Write atomically (temp file + rename), so a session killed mid-write never leaves half a state file. */
export function saveWork(root, work) {
  const file = workPath(root, work.id);
  mkdirSync(dirname(file), { recursive: true });
  const ignore = join(workDir(root), '.gitignore');
  if (!existsSync(ignore)) writeFileSync(ignore, '.local/\n');
  const tmp = `${file}.${process.pid}.tmp`;
  writeFileSync(tmp, `${JSON.stringify(work, null, 2)}\n`);
  renameSync(tmp, file);
  return file;
}

// ---- locks ----------------------------------------------------------------------------------------------------------
// A lock is a directory (mkdir is atomic) holding its owner's pid, under .work/.local/ so it is never committed. It is
// per machine. `<id>.write` is held for the instant of a read-modify-write; `<id>.run` for the life of a driver.

const sleepSync = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
const pidAlive = (pid) => { try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; } };
const readPid = (dir) => { try { return Number(readFileSync(join(dir, 'pid'), 'utf8')) || null; } catch { return null; } };

/** Take the named lock, waiting up to `waitMs`. Returns a release function, or null when a live process holds it. */
export function lock(root, name, { waitMs = 0 } = {}) {
  const dir = join(workDir(root), '.local', `${name}.lock`);
  const until = Date.now() + waitMs;
  mkdirSync(dirname(dir), { recursive: true });
  for (;;) {
    try {
      mkdirSync(dir);
      writeFileSync(join(dir, 'pid'), String(process.pid));
      return () => { if (readPid(dir) === process.pid) rmSync(dir, { recursive: true, force: true }); };
    } catch (e) { if (e.code !== 'EEXIST') throw e; }
    const pid = readPid(dir);
    let age = 0;
    try { age = Date.now() - statSync(dir).mtimeMs; } catch { continue; } // released meanwhile: try again
    const held = pid ? pidAlive(pid) : age < 5000; // no pid yet: its creator is mid-write
    if (!held) {
      // A dead owner: move the lock aside, make sure it is still the one examined, and remove it.
      const aside = `${dir}.stale.${process.pid}.${Date.now()}`;
      try {
        renameSync(dir, aside);
        if (readPid(aside) === pid) { rmSync(aside, { recursive: true, force: true }); continue; }
        renameSync(aside, dir);
      } catch { /* someone else took it over first */ }
    }
    if (Date.now() >= until) return null;
    sleepSync(50);
  }
}

/** Read-modify-write under the write lock, so two commands never overwrite each other. Returns what `fn` returns. */
export function update(root, id, fn, { waitMs = 30000 } = {}) {
  const release = lock(root, `${id}.write`, { waitMs });
  if (!release) throw new Error(`${id}: another wk command is writing this initiative; try again`);
  try {
    const work = loadWork(root, id);
    const res = fn(work);
    saveWork(root, work);
    return res;
  } finally { release(); }
}

// ---- the environment agents and checks run in -------------------------------------------------------------------------
// An allowlist: only these names, WK_*, and what the operator passes (`--env-pass`, WK_ENV_PASS; `PREFIX_*` allowed).
// GitHub and git variables, and names that end like a secret (TOKEN, SECRET, PASSWORD, CREDENTIALS, API_KEY, with or
// without _FILE), pass only when named exactly, so a worker cannot push or merge with the driver's credentials.
const ENV_BASE = ['PATH', 'HOME', 'LANG', 'LC_ALL', 'LC_CTYPE', 'TERM', 'TZ', 'USER', 'SHELL', 'TMPDIR', 'CI',
  'HTTPS_PROXY', 'HTTP_PROXY', 'NO_PROXY', 'https_proxy', 'http_proxy', 'no_proxy', 'NODE_EXTRA_CA_CERTS', 'SSL_CERT_FILE', 'NODE_USE_ENV_PROXY',
  'SYSTEMROOT', 'WINDIR', 'COMSPEC', 'PATHEXT', 'USERPROFILE', 'APPDATA', 'LOCALAPPDATA', 'TEMP', 'TMP', 'HOMEDRIVE', 'HOMEPATH', 'USERNAME', 'PROGRAMFILES', 'PROGRAMDATA'];
const ENV_DENY = /^(GH_|GITHUB_|GIT_)|(TOKEN|SECRET|PASSWORD|PASSWD|CREDENTIALS?|API_?KEY)(_FILE)?$/i;

export function workerEnv(pass = [], base = process.env) {
  const win = process.platform === 'win32';
  const out = {};
  for (const [k, v] of Object.entries(base)) {
    const listed = pass.includes(k);
    const allowed = listed || ENV_BASE.includes(win ? k.toUpperCase() : k) || k.startsWith('WK_') || pass.some((p) => p.endsWith('*') && k.startsWith(p.slice(0, -1)));
    if (allowed && !(ENV_DENY.test(k) && !listed)) out[k] = v;
  }
  return out;
}

/** Active initiatives (not done or abandoned), newest last. */
export function activeWork(root) {
  return listWork(root).map((id) => { try { return loadWork(root, id); } catch { return null; } })
    .filter((w) => w && w.schema === SCHEMA && w.status === 'active');
}

// ---- creation -------------------------------------------------------------------------------------------------------

export function newWork({ id, intent, tier = 'standard', owner = 'owner', base = null, asks = null }) {
  if (!/^[a-z0-9][a-z0-9-]{0,63}$/.test(String(id))) throw new Error('id: lowercase letters, digits and dashes');
  if (!TIERS.includes(tier)) throw new Error(`tier: one of ${TIERS.join(', ')}`);
  if (!intent || !String(intent).trim()) throw new Error('intent: the request, in its own words');
  return {
    schema: SCHEMA, id, intent: String(intent), tier, status: 'active', owner, base,
    asks: asks ?? [{ id: 'A1', text: String(intent), covered_by: [] }],
    authority: { owner_only: [...OWNER_ONLY_DEFAULT] },
    budget: { ...DEFAULT_BUDGET },
    scope: { allow: [] },
    requirements: [], approval: null, tasks: [], decisions: [], costs: [], reconciliations: [],
    log: [{ at: now(), event: 'created', note: tier }],
  };
}

// ---- structure checks (traceability, coverage, order) -----------------------------------------------------------

export function requirementsHash(work) {
  return sha(stable({ asks: work.asks, requirements: (work.requirements || []).map(({ id, must, text, accept, gap }) => ({ id, must, text, accept, gap })) }));
}

/** The fields that define a task (what a planner may write); everything else on a task is state. */
export const TASK_DEF = ['id', 'title', 'traces', 'prereq_for', 'why', 'depends', 'verify', 'files', 'detail', 'review', 'needs'];
const only = (o, keys) => Object.fromEntries(keys.filter((k) => o?.[k] !== undefined).map((k) => [k, o[k]]));
export const taskHash = (t) => sha(stable(only(t, TASK_DEF)));
export const planHash = (work) => sha(stable([requirementsHash(work), (work.tasks || []).map((t) => only(t, TASK_DEF))]));
/** Tasks not started yet that no independent plan review has seen as they are now written. */
export function unreviewed(work) {
  const seen = work.plan_review?.reviewed || {};
  // A review read the tasks against the requirements as they then stood: change those, and nothing counts as seen.
  const moved = work.plan_review?.requirements !== requirementsHash(work);
  return (work.tasks || []).filter((t) => ['todo', 'failed'].includes(t.state || 'todo') && (moved || seen[t.id] !== taskHash(t))).map((t) => t.id);
}

export function approvalValid(work) {
  return !!(work.approval && work.approval.hash === requirementsHash(work));
}

const acceptIndex = (work) => {
  const m = new Map();
  for (const r of work.requirements || []) for (const a of r.accept || []) m.set(a.id, { ...a, requirement: r.id });
  return m;
};

/** Every problem with the initiative's structure. An empty list means the plan is executable. */
export function validate(work) {
  const errors = [];
  const e = (code, msg) => errors.push({ code, msg });
  if (!work || work.schema !== SCHEMA) return [{ code: 'schema', msg: `schema must be ${SCHEMA}` }];
  if (!TIERS.includes(work.tier)) e('schema', `tier must be one of ${TIERS.join(', ')}`);
  const reqs = work.requirements || [];
  const tasks = work.tasks || [];
  const reqIds = new Set();
  const accIds = acceptIndex(work);
  for (const r of reqs) {
    if (!r.id || reqIds.has(r.id)) e('id', `requirement id missing or repeated: ${r.id}`);
    reqIds.add(r.id);
    if (!r.text) e('requirement', `${r.id}: no text`);
    if (r.must !== false && !(r.accept || []).length) e('untestable', `${r.id}: a must requirement needs at least one acceptance check (observable done)`);
    for (const a of r.accept || []) if (!a.id || (!a.run && !a.human)) e('accept', `${r.id}: acceptance ${a.id || '?'} needs an id and either run (a command) or human (what a person checks)`);
  }
  for (const a of work.asks || []) {
    const cov = a.covered_by || [];
    if (!cov.length && !a.excluded) e('missing-requirement', `ask ${a.id} ("${String(a.text).slice(0, 60)}") is covered by no requirement and not excluded with a reason`);
    for (const rid of cov) if (!reqIds.has(rid)) e('ref', `ask ${a.id} names unknown requirement ${rid}`);
  }
  const taskIds = new Map();
  for (const t of tasks) {
    if (!t.id || taskIds.has(t.id)) e('id', `task id missing or repeated: ${t.id}`);
    taskIds.set(t.id, t);
  }
  // Which tasks serve a requirement, directly or as a declared prerequisite of one that does.
  const serves = new Map();
  const servesReq = (t, seen = new Set()) => {
    if (serves.has(t.id)) return serves.get(t.id);
    if (seen.has(t.id)) return false;
    seen.add(t.id);
    let ok = (t.traces || []).some((r) => reqIds.has(r));
    if (!ok && (t.prereq_for || []).length) ok = t.prereq_for.some((id) => taskIds.has(id) && servesReq(taskIds.get(id), seen));
    serves.set(t.id, ok);
    return ok;
  };
  const twins = new Map();
  for (const t of tasks) {
    if (!t.title) e('task', `${t.id}: no title`);
    for (const r of t.traces || []) if (!reqIds.has(r)) e('ref', `${t.id} traces unknown requirement ${r}`);
    for (const p of t.prereq_for || []) if (!taskIds.has(p)) e('ref', `${t.id} is prerequisite for unknown task ${p}`);
    if ((t.prereq_for || []).length && !t.why) e('unjustified', `${t.id}: a prerequisite needs a why`);
    if (!servesReq(t)) e('unjustified', `${t.id}: traces no requirement and is no prerequisite of a task that does; drop it or justify it`);
    // Naming a requirement is not showing a contribution: complex work says, per task, why the requirement needs it.
    if (work.tier === 'complex' && (t.traces || []).length && !t.why && ['todo', 'failed'].includes(t.state || 'todo')) e('unjustified', `${t.id}: say in one sentence why ${t.traces.join(', ')} needs this task (why)`);
    if (t.unneeded && t.state !== 'parked') e('unnecessary', `${t.id}: ${(t.traces || []).join(', ')} already passes without it (${t.unneeded.passing.join(', ')}); remove it, or give the requirement a check that shows what it adds`);
    if ((t.traces || []).length) {
      const key = stable([[...t.traces].sort(), only(t.verify || {}, ['run', 'expect', 'accept', 'human'])]);
      if (twins.has(key)) e('duplicate', `${t.id} repeats ${twins.get(key)}: the same requirement and the same check; merge them, or give each its own check`);
      else twins.set(key, t.id);
    }
    for (const d of t.depends || []) if (!taskIds.has(d)) e('ref', `${t.id} depends on unknown task ${d}`);
    for (const p of t.prereq_for || []) if (taskIds.has(p) && !(taskIds.get(p).depends || []).includes(t.id)) e('order', `${t.id} is a prerequisite of ${p}, so ${p} must depend on it`);
    const v = t.verify || {};
    if (!v.run && !v.accept && !v.human) e('unverifiable', `${t.id}: needs verify.run (a command), verify.accept (an acceptance id) or verify.human`);
    if (v.accept && !accIds.has(v.accept)) e('ref', `${t.id} verifies by unknown acceptance ${v.accept}`);
    if (t.state && !TASK_STATES.includes(t.state)) e('state', `${t.id}: unknown state ${t.state}`);
    for (const d of t.needs || []) if (!(work.decisions || []).some((x) => x.id === d)) e('ref', `${t.id} needs unknown decision ${d}`);
  }
  // A failed independent review of this very plan stands until the plan changes.
  const pr = work.plan_review;
  if (pr && pr.pass === false && pr.hash === planHash(work)) for (const f of pr.findings?.length ? pr.findings : ['the reviewer rejected the plan without saying why']) e('plan-review', `plan review by ${pr.by}: ${f}`);
  // Coverage: each must requirement is either already met (gap: false, checked at reconcile) or served by a task.
  for (const r of reqs) {
    if (r.must === false || r.gap === false) continue;
    if (!tasks.some((t) => (t.traces || []).includes(r.id))) e('uncovered', `${r.id}: no task traces it; add one, or set gap: false if inspection shows it is already met`);
  }
  // Dependency cycles.
  const state = new Map();
  const visit = (id, path) => {
    if (state.get(id) === 2) return;
    if (state.get(id) === 1) { e('cycle', `dependency cycle: ${[...path, id].join(' -> ')}`); return; }
    state.set(id, 1);
    for (const d of (taskIds.get(id)?.depends || [])) if (taskIds.has(d)) visit(d, [...path, id]);
    state.set(id, 2);
  };
  for (const id of taskIds.keys()) visit(id, []);
  // Complex work defines done, and has it approved, before it derives tasks.
  if (work.tier === 'complex' && tasks.length && !approvalValid(work)) e('unapproved', 'complex work: requirements and acceptance must be approved (and unchanged since) before tasks exist; run `wk approve requirements`');
  return errors;
}

/** Problems with the definition of done alone (asks, requirements, acceptance), before any task exists. */
export function requirementErrors(work) {
  return validate({ ...work, tier: 'standard', tasks: [] }).filter((x) => x.code !== 'uncovered');
}

// ---- the next action (automatic continuation) ---------------------------------------------------------------------

const verified = (t) => t?.state === 'verified';
export function taskMap(work) { return new Map((work.tasks || []).map((t) => [t.id, t])); }

/** Tasks that can never run because something they depend on, directly or not, is parked. */
export function blockedTasks(work) {
  const m = taskMap(work);
  const out = new Set();
  const bad = (t, seen = new Set()) => {
    if (seen.has(t.id)) return false;
    seen.add(t.id);
    return (t.depends || []).some((d) => { const x = m.get(d); return x && (x.state === 'parked' || bad(x, seen)); });
  };
  for (const t of m.values()) if (t.state !== 'verified' && t.state !== 'parked' && bad(t)) out.add(t.id);
  return out;
}

export const spent = (work) => (work.costs || []).reduce((s, c) => s + (Number(c.usd) || 0), 0);

/**
 * What any driver should do next. Deterministic: the same file gives the same answer in every tool.
 * Actions: fix-plan, approve-requirements, ask-owner, resume, start, verify, review, await-human, reconcile, gap, stop, done.
 */
export function next(work) {
  if (work.status === 'done') return { action: 'done', reason: 'reconciled: every must requirement passed its acceptance' };
  if (work.status === 'abandoned') return { action: 'stop', reason: 'abandoned' };
  if (work.tier === 'complex' && !approvalValid(work) && (work.requirements || []).length && !requirementErrors(work).length) {
    return { action: 'approve-requirements', reason: work.approval ? 'requirements changed since they were approved' : 'complex work needs approved requirements before tasks', owner_only: !(work.authority?.agent_may || []).includes('approve-requirements') };
  }
  // A reviewer that refuses plan after plan is stopped by the owner, not by the budget.
  const pr = work.plan_review;
  if (pr && pr.pass === false && pr.hash === planHash(work) && Number(pr.refused || 0) >= PLAN_REFUSALS) {
    return { action: 'ask-owner', decisions: [], tasks: [], reason: `the plan review has refused ${pr.refused} plans in a row (the last: ${(pr.findings || []).join('; ') || 'no finding given'}); the owner accepts the plan as written (wk review-plan --pass --by ${work.owner}), sends it back once more (wk review-plan --again --by ${work.owner}) or says what to change (wk review-plan --fail --by ${work.owner} --note "...")` };
  }
  const errors = validate(work);
  if (errors.length) return { action: 'fix-plan', reason: `${errors.length} plan problem(s)`, errors };
  if (!(work.requirements || []).length) return { action: 'fix-plan', reason: 'no requirements yet: define done first', errors: [] };
  const b = { ...DEFAULT_BUDGET, ...(work.budget || {}) };
  if (b.max_cost_usd != null && spent(work) >= b.max_cost_usd) return { action: 'stop', reason: `budget: spent $${spent(work).toFixed(2)} of $${b.max_cost_usd}` };
  const tasks = work.tasks || [];
  const m = taskMap(work);
  const ownerKinds = work.authority?.owner_only || OWNER_ONLY_DEFAULT;
  const pending = (t) => (t.needs || []).map((d) => work.decisions.find((x) => x.id === d)).filter((d) => d && d.choice == null);
  const depsOk = (t) => (t.depends || []).every((d) => verified(m.get(d)));
  // 1. Recovery first: work a dead session left half done.
  const doing = tasks.find((t) => t.state === 'doing');
  if (doing) return { action: 'resume', task: doing.id, reason: 'claimed but never verified: continue it, then verify' };
  const rev = tasks.find((t) => t.state === 'review');
  if (rev) return { action: 'review', task: rev.id, reason: 'check passed; needs an independent review' };
  // Complex work: a reader who did not write the plan reviews it before anything in it starts.
  if (work.tier === 'complex') {
    const un = unreviewed(work);
    if (un.length) return { action: 'review-plan', tasks: un, reason: `complex work: ${un.join(', ')} not yet seen by an independent plan review (is each task needed, is anything missing or repeated)` };
  }
  // 2. Ready work, in plan order.
  const blocked = blockedTasks(work);
  const waitingOwner = [];
  const agentDecides = [];
  for (const t of tasks) {
    if (!['todo', 'failed'].includes(t.state || 'todo') || blocked.has(t.id) || !depsOk(t)) continue;
    const p = pending(t);
    if (p.length) {
      for (const d of p) (ownerKinds.includes(d.kind) ? waitingOwner : agentDecides).push(d.id);
      continue;
    }
    return { action: 'start', task: t.id, reason: t.state === 'failed' ? `retry ${Number(t.attempts || 0) + 1} of ${b.max_attempts}: ${t.last_failure || 'previous attempt failed'}` : 'ready: dependencies verified' };
  }
  if (agentDecides.length) return { action: 'decide', decisions: [...new Set(agentDecides)], reason: 'a task waits on a decision you may make: choose, record it with wk decide, continue' };
  const awaiting = tasks.filter((t) => t.state === 'awaiting');
  if (waitingOwner.length || awaiting.length) {
    return { action: 'ask-owner', decisions: [...new Set(waitingOwner)], tasks: awaiting.map((t) => t.id), reason: 'only the owner can answer these; everything else that could run has run' };
  }
  const parked = tasks.filter((t) => t.state === 'parked').map((t) => t.id);
  if (parked.length && blocked.size) return { action: 'stop', reason: `parked after ${b.max_attempts} failed attempts: ${parked.join(', ')}; blocked behind them: ${[...blocked].join(', ')}`, tasks: [...parked, ...blocked] };
  const open = tasks.filter((t) => !['verified', 'parked'].includes(t.state) && !blocked.has(t.id));
  if (open.length) return { action: 'stop', reason: `stuck: ${open.map((t) => t.id).join(', ')} cannot start`, tasks: open.map((t) => t.id) };
  // 3. Every task is verified or parked: the outcome decides, not the list.
  const last = (work.reconciliations || []).at(-1);
  if (last && !last.ok && last.at >= lastTaskChange(work)) {
    if (parked.length) return { action: 'stop', reason: `parked after ${b.max_attempts} failed attempts: ${parked.join(', ')}; outcome not met`, tasks: parked, failing: last.failing };
    const human = new Set((last.results || []).filter((x) => x.human).map((x) => x.accept));
    if (last.failing.length && last.failing.every((f) => human.has(f)) && !(last.unfinished || []).length) {
      return { action: 'ask-owner', reason: `the checks pass; waiting on the owner's acceptance: ${last.failing.join(', ')}`, decisions: [], tasks: [], acceptance: last.failing };
    }
    return { action: 'gap', reason: 'every task is verified but the outcome is not: derive tasks for the failing acceptance', failing: last.failing };
  }
  // A check that decides done was changed after work started: accepting that is the owner's, before any reconcile.
  const pins = pinProblems(work);
  if (pins.length) return { action: 'ask-owner', decisions: [], tasks: [], reason: pins.join('; ') };
  return { action: 'reconcile', reason: parked.length ? `tasks parked (${parked.join(', ')}); check whether the outcome is met anyway` : 'every task verified: check the outcome itself' };
}

function lastTaskChange(work) {
  let t = '';
  for (const x of work.log || []) if (['started', 'verified', 'failed', 'parked', 'task-added', 'approved', 'reopened'].includes(x.event) && x.at > t) t = x.at;
  return t;
}

/** Tasks a driver may run now: those left `doing` first, then ready ones, in plan order. A parallel driver takes several. */
export function runnable(work, limit = 1) {
  if (!['start', 'resume'].includes(next(work).action)) return [];
  const tasks = work.tasks || [];
  const m = taskMap(work);
  const blocked = blockedTasks(work);
  const open = (t) => (t.needs || []).some((d) => work.decisions.find((x) => x.id === d)?.choice == null);
  const unseen = new Set(work.tier === 'complex' ? unreviewed(work) : []); // added while another task was being built: the plan review comes first
  const ready = tasks.filter((t) => ['todo', 'failed'].includes(t.state || 'todo') && !blocked.has(t.id) && !unseen.has(t.id) && (t.depends || []).every((d) => verified(m.get(d))) && !open(t));
  return [...tasks.filter((t) => t.state === 'doing'), ...ready].slice(0, Math.max(1, Number(limit) || 1)).map((t) => t.id);
}

// ---- pinned checks ----------------------------------------------------------------------------------------------------
// Once work starts, the checks that decide done are pinned. Weakening one afterwards (say, to `true`) blocks
// reconcile and fails CI until the owner re-pins them (`wk approve checks`). Adding checks is always allowed.
const checkHash = (c) => sha(stable({ run: c?.run ?? null, expect: c?.expect ?? null, human: c?.human ?? null, accept: c?.accept ?? null }));

export function pinChecks(work) {
  const pins = (work.pins ||= {});
  for (const r of work.requirements || []) for (const a of r.accept || []) if (!(a.id in pins)) pins[a.id] = checkHash(a);
  return work;
}

/** Checks changed or removed since they were pinned. */
export function pinProblems(work) {
  const out = [];
  const acc = acceptIndex(work);
  for (const [id, h] of Object.entries(work.pins || {})) if (!acc.has(id) || checkHash(acc.get(id)) !== h) out.push(`acceptance ${id} changed after work started; the owner re-pins with wk approve checks`);
  for (const t of work.tasks || []) if (t.pin && checkHash(t.verify) !== t.pin) out.push(`${t.id}: its check changed after it started; the owner re-pins with wk approve checks`);
  return out;
}

// ---- transitions ----------------------------------------------------------------------------------------------------

function findTask(work, id) {
  const t = (work.tasks || []).find((x) => x.id === id);
  if (!t) throw new Error(`no task ${id}`);
  return t;
}
const logEv = (work, event, extra = {}) => { (work.log ||= []).push({ at: now(), event, ...extra }); };

/** Claim a task. Refuses anything the plan does not justify or whose dependencies are not verified. */
export function start(work, id, { by = 'agent' } = {}) {
  const errors = validate(work);
  if (errors.length) throw new Error(`plan has problems; run wk validate: ${errors[0].msg}`);
  const t = findTask(work, id);
  const n = next(work);
  if (n.action === 'resume' && n.task === id) return work;
  if (!(['todo', 'failed'].includes(t.state || 'todo'))) throw new Error(`${id} is ${t.state}; only todo or failed tasks start`);
  const m = taskMap(work);
  const missing = (t.depends || []).filter((d) => !verified(m.get(d)));
  if (missing.length) throw new Error(`${id} depends on ${missing.join(', ')}, not verified yet`);
  const open = (t.needs || []).filter((d) => work.decisions.find((x) => x.id === d)?.choice == null);
  if (open.length) throw new Error(`${id} waits on decision ${open.join(', ')}`);
  if (work.tier === 'complex' && !approvalValid(work)) throw new Error('complex work: requirements are not approved');
  if (work.tier === 'complex' && unreviewed(work).includes(id)) throw new Error(`complex work: no independent plan review has seen ${id} as it is now written (wk review-plan)`);
  pinChecks(work);
  if (!t.pin) t.pin = checkHash(t.verify);
  t.state = 'doing';
  t.builder = by;
  logEv(work, 'started', { task: id, by });
  return work;
}

/**
 * A driver records each builder it launches before launching it. A record still there at the next dispatch means the
 * last one never came back (the run was killed): that is counted, and at the attempt budget the task is parked, so a
 * builder that takes the run down every time cannot be retried for ever.
 */
export function dispatch(work, id, { by, role = 'builder' }) {
  const t = findTask(work, id);
  const b = { ...DEFAULT_BUDGET, ...(work.budget || {}) };
  if (t.run) {
    t.interrupted = Number(t.interrupted || 0) + 1;
    logEv(work, 'interrupted', { task: id, note: `the dispatch to ${t.run.by} never came back` });
    if (t.interrupted >= b.max_attempts) {
      delete t.run;
      t.state = 'parked';
      t.last_failure = `interrupted ${t.interrupted} times: each run was killed while an agent was working on this task`;
      logEv(work, 'parked', { task: id, by: 'wk', note: t.last_failure });
      return { parked: true };
    }
  }
  if (role === 'builder') {
    if (t.state !== 'doing') start(work, id, { by });
    t.builder = by;
  }
  t.run = { by, at: now(), role };
  return { parked: false };
}

/** The same record for an agent that works on the plan itself (planner, decider): twice interrupted, the run stops. */
export function dispatchPlan(work, { by }) {
  const b = { ...DEFAULT_BUDGET, ...(work.budget || {}) };
  if (work.run) {
    work.interrupted = Number(work.interrupted || 0) + 1;
    logEv(work, 'interrupted', { note: `the dispatch to ${work.run.by} never came back` });
    if (work.interrupted >= b.max_attempts) { delete work.run; work.interrupted = 0; return { stopped: true }; }
  }
  work.run = { by, at: now() };
  return { stopped: false };
}

// Shell, git and glob helpers used by verification. `exec` ({env, uid, gid}) is how a driver runs them in the
// worker's clean environment and, in separate-user mode, as the worker (so nothing the worker wrote runs as the driver).
const execOpts = (exec) => (exec ? { ...(exec.env ? { env: exec.env } : {}), ...(exec.uid != null ? { uid: exec.uid, gid: exec.gid ?? exec.uid } : {}) } : {});
/**
 * After a separate-user run the checkout is the worker's (its .git/config and test files are the worker's to write)
 * while .work/ is root's. Root working in such a checkout by hand (`wk check`, `wk start`) runs git and the checks
 * as that worker, never as root. Anyone else, and root where .work/ is not root's own (CI under sudo), runs as itself.
 */
export function asOwner(cwd, exec) {
  if (exec?.uid != null || process.getuid?.() !== 0) return exec;
  try {
    const st = lstatSync(join(cwd, '.git'));
    if (st.uid !== 0 && lstatSync(join(cwd, '.work')).uid === 0) return { ...(exec || {}), uid: st.uid, gid: st.gid };
  } catch { /* not such a checkout */ }
  return exec;
}
export function runCheck(command, { cwd, timeoutMs = 10 * 60 * 1000, exec } = {}) {
  const r = spawnSync(process.platform === 'win32' ? 'cmd' : 'sh', process.platform === 'win32' ? ['/c', command] : ['-c', command], { cwd, encoding: 'utf8', timeout: timeoutMs, maxBuffer: 32 << 20, ...execOpts(asOwner(cwd, exec)) });
  const out = `${r.stdout || ''}${r.stderr || ''}`;
  return { exit: r.error ? -1 : r.status, out, timedOut: !!(r.error && r.error.code === 'ETIMEDOUT') };
}
/** git, never running a repository hook, and trusting this checkout whoever owns it (separate-user mode). */
export function git(cwd, args, exec) {
  return spawnSync('git', ['-c', 'core.hooksPath=/dev/null', '-c', `safe.directory=${cwd}`, ...args], { cwd, encoding: 'utf8', ...execOpts(asOwner(cwd, exec)) });
}
/** Is there work in the checkout that no commit holds? (`.work/` is the loop's own and does not count.) */
export function uncommitted(cwd, exec) {
  return git(cwd, ['status', '--porcelain'], exec).stdout.split('\n').some((l) => l && !l.slice(3).startsWith('.work/'));
}
export function gitHead(cwd, exec) {
  const r = git(cwd, ['rev-parse', 'HEAD'], exec);
  return r.status === 0 ? r.stdout.trim() : null;
}
export function changedFiles(cwd, base, exec) {
  const files = new Set();
  const add = (args) => { const r = git(cwd, args, exec); if (r.status === 0) r.stdout.split('\n').filter(Boolean).forEach((f) => files.add(f)); };
  // No rename detection (a moved file counts under its old name too) and no quoting of unusual names.
  add(['-c', 'core.quotepath=off', 'diff', '--name-only', '--no-renames', base || 'HEAD']);
  add(['-c', 'core.quotepath=off', 'ls-files', '--others', '--exclude-standard']);
  return [...files];
}
export function globToRegExp(glob) {
  let re = '';
  for (let i = 0; i < glob.length; i++) {
    const c = glob[i];
    if (c === '*' && glob[i + 1] === '*') { re += glob[i + 2] === '/' ? '(?:.*/)?' : '.*'; i += glob[i + 2] === '/' ? 2 : 1; }
    else if (c === '*') re += '[^/]*';
    else if (c === '?') re += '[^/]';
    else re += c.replace(/[.+^${}()|[\]\\]/g, '\\$&');
  }
  return new RegExp(`^${re}$`);
}
/**
 * Files a task may not have changed: anything outside `allow` (when it is set), and anything matching `protect`
 * (the checks' own scripts, a goal file) whatever `allow` says. `.work/` (the state itself) is always in scope.
 */
export function outOfScope(files, allow, protect) {
  const yes = (allow || []).map(globToRegExp);
  const no = (protect || []).map(globToRegExp);
  return files.filter((f) => !f.startsWith('.work/') && (no.some((r) => r.test(f)) || (yes.length > 0 && !yes.some((r) => r.test(f)))));
}

function judge(check, cwd, timeoutMs, exec) {
  const r = runCheck(check.run, { cwd, timeoutMs, exec });
  let ok = r.exit === 0;
  if (ok && check.expect) ok = new RegExp(check.expect, 'm').test(r.out);
  const tail = r.out.trimEnd().split(/\r?\n/).slice(-6).join('\n').slice(-600);
  return { ok, exit: r.exit, out_sha256: sha(r.out), tail, timed_out: r.timedOut };
}

/**
 * Run a task's check (and the scope check) without changing anything. Slow; a driver calls it outside the write lock
 * and hands the result to `verify`.
 */
export function runTaskCheck(work, id, { cwd, timeoutMs, changed = null, exec } = {}) {
  const t = findTask(work, id);
  const check = t.verify?.accept ? acceptIndex(work).get(t.verify.accept) : t.verify;
  const human = !!(check?.human && !check?.run);
  const ev = { at: now(), commit: gitHead(cwd, exec), check: check?.run ?? null };
  let ok = true;
  let reason = '';
  if (!human) {
    Object.assign(ev, judge(check, cwd, timeoutMs, exec));
    ok = ev.ok;
    if (!ok) reason = ev.timed_out ? 'check timed out' : `check failed (exit ${ev.exit})`;
  }
  const files = changed ?? changedFiles(cwd, work.base, exec);
  const guarded = outOfScope(files, [], work.scope?.protect);
  const bad = outOfScope(files, work.scope?.allow, work.scope?.protect);
  if (ok && bad.length) { ok = false; reason = guarded.length ? `changed a protected: ${guarded.slice(0, 5).join(', ')}` : `files outside scope: ${bad.slice(0, 5).join(', ')}`; ev.scope_violation = bad; }
  ev.ok = ok;
  return { ok, reason, human, ev };
}

/**
 * Verify a task by running its check here, never by reading a claim. Passing moves it to verified (or review, or
 * awaiting a person); failing counts an attempt, and the attempt that reaches the budget parks it.
 */
/**
 * Record what a task's check said before any work was done on it (`result` from runTaskCheck). Passing already: there
 * is nothing to build, so the result becomes the task's evidence and no agent is spent. Failing: kept as `red`, so the
 * later pass is a fix that was seen failing first. A check only the owner can make says nothing either way, and
 * neither does a pass that rests on uncommitted work (`dirty`).
 */
export function before(work, id, result, { by = 'wk', cwd, dirty = false, served = null } = {}) {
  const t = findTask(work, id);
  if (result.human) return { met: false, state: t.state };
  // Its own check fails, yet everything its requirements ask for already passes: the task adds nothing the
  // definition of done can see. It goes back to the plan (validate reports it) instead of to a builder.
  if (!result.ok && served?.length) {
    t.unneeded = { at: now(), passing: served };
    t.not_needed = Number(t.not_needed || 0) + 1;
    delete t.run;
    delete t.pin; // it never started: a planner told to change its check must be able to
    // Sent back once. Found not needed again after the plan was changed, it is the owner's: the definition of done
    // cannot see what this task adds, and no number of planning rounds will make it.
    t.state = t.not_needed > 1 ? 'parked' : 'todo';
    if (t.state === 'parked') t.last_failure = `found not needed twice: ${(t.traces || []).join(', ')} passes without it (${served.join(', ')})`;
    logEv(work, 'unneeded', { task: id, by, note: `${(t.traces || []).join(', ')} already passes: ${served.join(', ')}` });
    return { met: false, unneeded: true, state: t.state };
  }
  // Passing because of work nobody committed is not "already met": the branch would not hold what the state claims.
  if (result.ok && dirty) return { met: false, uncommitted: true, state: t.state };
  if (result.ok) {
    const v = verify(work, id, { cwd, by, result: { ...result, ev: { ...result.ev, note: 'already met: the check passed before any work, so no agent was run' } } });
    return { met: true, state: v.state };
  }
  t.red ||= { at: result.ev.at, commit: result.ev.commit, exit: result.ev.exit ?? null, ok: false };
  return { met: false, state: t.state };
}

/**
 * The acceptance checks that already pass for every requirement a task serves, or null when at least one does not
 * (or when the task's own check is one of them, or a person still has to look). Runs the checks: call it outside a lock.
 */
export function servedAlready(work, id, { cwd, timeoutMs, exec } = {}) {
  const t = findTask(work, id);
  const reqs = (work.requirements || []).filter((r) => (t.traces || []).includes(r.id));
  const checks = reqs.flatMap((r) => r.accept || []);
  if (!checks.length || checks.some((a) => !a.run || a.id === t.verify?.accept)) return null;
  for (const a of checks) if (!judge(a, cwd, timeoutMs, exec).ok) return null;
  return checks.map((a) => a.id);
}

/**
 * Take a planner's proposal into the plan. Only the definition can change: asks, requirements, and tasks whose work
 * has not started or been judged. State, evidence, approvals, decisions, authority, budget and scope are not a
 * planner's to write, whatever the proposal carries. A changed requirement voids the owner's approval as always.
 */
export function propose(work, proposal, { by = 'planner' } = {}) {
  const p = proposal && typeof proposal === 'object' && !Array.isArray(proposal) ? proposal : {};
  const notes = [];
  // Only well-formed entries are taken: a field of the wrong type would make every later read of the file throw, and
  // the planner that could repair it would never run again. An empty list is not a proposal to delete everything.
  const text = (v) => typeof v === 'string';
  const names = (v) => Array.isArray(v) && v.every(text);
  const shaped = (o, spec, what) => {
    const bad = Object.keys(spec).filter((k) => o[k] !== undefined && !spec[k](o[k]));
    if (!text(o.id) || !o.id) bad.push('id');
    if (bad.length) notes.push(`${text(o.id) && o.id ? o.id : `a ${what}`}: not taken (${[...new Set(bad)].join(', ')} malformed)`);
    return !bad.length;
  };
  const check = (v) => v && typeof v === 'object' && !Array.isArray(v) && ['run', 'expect', 'accept', 'human'].every((k) => v[k] === undefined || text(v[k]));
  const flag = (v) => typeof v === 'boolean';
  const list = (v) => (Array.isArray(v) ? v.filter((x) => x && typeof x === 'object' && !Array.isArray(x)) : null);
  const asks = (list(p.asks) || []).map((a) => only(a, ['id', 'text', 'covered_by', 'excluded'])).filter((a) => shaped(a, { text, covered_by: names, excluded: text }, 'ask'));
  // By id, like tasks: an entry that was not sent is kept. (Replacing the list made a planner who sent the one
  // requirement it changed delete all the others.)
  const merge = (have, sent) => { const out = [...(have || [])]; for (const x of sent) { const i = out.findIndex((y) => y.id === x.id); if (i < 0) out.push(x); else out[i] = x; } return out; };
  if (asks.length) work.asks = merge(work.asks, asks);
  const reqs = (list(p.requirements) || []).map((r) => ({ ...only(r, ['id', 'must', 'text', 'gap']), accept: (list(r.accept) || []).map((a) => only(a, ['id', 'run', 'expect', 'human'])).filter((a) => shaped(a, { run: text, expect: text, human: text }, 'check')) }))
    .filter((r) => shaped(r, { text, must: flag, gap: flag }, 'requirement'));
  if (reqs.length) work.requirements = merge(work.requirements, reqs);
  const settled = (t) => !['todo', 'failed', 'parked'].includes(t.state || 'todo');
  work.tasks ||= [];
  for (const id of Array.isArray(p.remove) ? p.remove : []) {
    const t = work.tasks.find((x) => x.id === id);
    if (t && settled(t)) notes.push(`${id}: not removed (it is ${t.state})`);
    else work.tasks = work.tasks.filter((x) => x.id !== id);
  }
  for (const raw of list(p.tasks) || []) {
    const def = only(raw, TASK_DEF);
    if (!shaped(def, { title: text, why: text, detail: text, traces: names, prereq_for: names, depends: names, files: names, needs: names, review: flag, verify: check }, 'task')) continue;
    const old = work.tasks.find((x) => x.id === def.id);
    if (!old) work.tasks.push({ ...def, state: 'todo' });
    else if (settled(old)) notes.push(`${def.id}: not changed (it is ${old.state})`);
    else {
      const same = taskHash(old) === taskHash(def); // sent again as it was: still not needed, if it was
      for (const k of TASK_DEF) delete old[k];
      if (!same) delete old.unneeded;
      Object.assign(old, def);
    }
  }
  work.planner = by;
  logEv(work, 'planned', { by, note: notes.join('; ') || undefined });
  return { notes };
}

/** How many plans in a row a review may refuse before the owner is asked. */
export const PLAN_REFUSALS = 3;
/**
 * Record an independent review of the plan. A pass covers the tasks as they are written now; a fail stands until the
 * plan changes. `refused` counts the plans refused in a row: a pass, or any review by the owner, starts it again.
 * `again`: the owner sends a refused plan back to the planner once more, with the findings as they stand.
 */
export function reviewPlan(work, { by, pass, findings = [], again = false }) {
  if (!by) throw new Error('a plan review needs a reviewer (--by)');
  if (again) {
    if (!isOwner(work, by)) throw new Error(`only the owner (${work.owner}) sends a refused plan back once more`);
    if (work.plan_review?.pass !== false) throw new Error('no refused plan to send back');
    work.plan_review.refused = 0;
    logEv(work, 'plan-sent-back', { by });
    return work.plan_review;
  }
  const name = (x) => String(x ?? '').trim().toLowerCase();
  if (name(by) === name(work.planner)) throw new Error(`the plan's reviewer must not be its planner (${work.planner})`);
  const said = (Array.isArray(findings) ? findings : [findings]).map((f) => String(f).slice(0, 400)).filter(Boolean).slice(0, 20);
  work.plan_review = {
    by, at: now(), pass: !!pass, findings: pass ? [] : said, hash: planHash(work),
    reviewed: pass ? Object.fromEntries((work.tasks || []).map((t) => [t.id, taskHash(t)])) : (work.plan_review?.reviewed || {}),
    requirements: pass ? requirementsHash(work) : (work.plan_review?.requirements ?? null),
    refused: pass || isOwner(work, by) ? 0 : Number(work.plan_review?.refused || 0) + 1,
  };
  logEv(work, pass ? 'plan-reviewed' : 'plan-rejected', { by, note: said.join('; ') || undefined });
  return work.plan_review;
}

export function verify(work, id, { cwd, by = 'wk', timeoutMs, changed = null, exec, result = null } = {}) {
  const t = findTask(work, id);
  if (!['doing', 'verified'].includes(t.state)) throw new Error(`${id} is ${t.state || 'todo'}; start it first (wk start ${id})`);
  const b = { ...DEFAULT_BUDGET, ...(work.budget || {}) };
  const { ok, reason, human, ev: ran } = result ?? runTaskCheck(work, id, { cwd, timeoutMs, changed, exec });
  const ev = { ...ran, by };
  (t.evidence ||= []).push(ev);
  delete t.run;
  if (ok) {
    t.last_failure = null;
    if (human) t.state = 'awaiting';
    else if (t.review) t.state = 'review';
    else t.state = 'verified';
    logEv(work, t.state === 'verified' ? 'verified' : t.state, { task: id, by });
  } else {
    t.attempts = Number(t.attempts || 0) + 1;
    t.last_failure = reason;
    t.state = t.attempts >= b.max_attempts ? 'parked' : 'failed';
    logEv(work, t.state === 'parked' ? 'parked' : 'failed', { task: id, by, note: reason });
  }
  return { ok, state: t.state, reason, evidence: ev };
}

/** An independent review: refused when the reviewer is the builder. */
export function review(work, id, { by, pass, note = '' }) {
  const t = findTask(work, id);
  if (t.state !== 'review') throw new Error(`${id} is ${t.state}; nothing to review`);
  if (!by || by === t.builder) throw new Error(`the reviewer must not be the builder (${t.builder})`);
  (t.reviews ||= []).push({ at: now(), by, pass: !!pass, note });
  if (pass) { t.state = 'verified'; logEv(work, 'verified', { task: id, by, note: 'review passed' }); }
  else {
    const b = { ...DEFAULT_BUDGET, ...(work.budget || {}) };
    t.attempts = Number(t.attempts || 0) + 1;
    t.last_failure = `review: ${note || 'changes requested'}`;
    t.state = t.attempts >= b.max_attempts ? 'parked' : 'failed';
    logEv(work, t.state === 'parked' ? 'parked' : 'failed', { task: id, by, note: t.last_failure });
  }
  return work;
}

/**
 * Reopen a parked task after its cause is found (a debugging round). The attempt budget restarts. An agent may do this
 * once per task; after that only the owner or a delegate may, because each reopen spends budget again.
 */
export function reopen(work, id, { by, why }) {
  const t = findTask(work, id);
  if (t.state !== 'parked') throw new Error(`${id} is ${t.state}; only a parked task reopens`);
  if (!why || !String(why).trim()) throw new Error('a reopen needs a reason: what was found and changed');
  if (Number(t.reopened || 0) >= 1 && !isOwner(work, by)) throw new Error(`${id} was reopened before; only the owner (${work.owner}) reopens it again`);
  t.reopened = Number(t.reopened || 0) + 1;
  t.attempts = 0;
  t.interrupted = 0;
  t.state = 'todo';
  logEv(work, 'reopened', { task: id, by, note: why });
  return work;
}

export function isOwner(work, by) { return by === work.owner || (work.authority?.delegates || []).includes(by); }

/** Owner-side approvals: the requirements (complex work), a human acceptance check, or a task waiting on a person. */
export function approve(work, what, { by }) {
  if (!isOwner(work, by) && !(what === 'requirements' && (work.authority?.agent_may || []).includes('approve-requirements'))) {
    throw new Error(`only the owner (${work.owner}) or a named delegate approves ${what}`);
  }
  if (what === 'checks') {
    if (!isOwner(work, by)) throw new Error(`only the owner (${work.owner}) re-pins checks`);
    work.pins = {};
    pinChecks(work);
    for (const t of work.tasks || []) if (t.pin) t.pin = checkHash(t.verify);
    logEv(work, 'approved', { by, note: 'checks re-pinned' });
    return work;
  }
  if (what === 'requirements') {
    const errors = requirementErrors(work);
    if (errors.length) throw new Error(`requirements have problems: ${errors[0].msg}`);
    if (!(work.requirements || []).length) throw new Error('no requirements to approve');
    work.approval = { by, at: now(), hash: requirementsHash(work) };
    logEv(work, 'approved', { by, note: 'requirements' });
    return work;
  }
  const t = (work.tasks || []).find((x) => x.id === what);
  if (t) {
    if (t.state !== 'awaiting') throw new Error(`${what} is ${t.state}, not awaiting a person`);
    t.state = 'verified';
    (t.evidence ||= []).push({ at: now(), by, ok: true, human: true });
    logEv(work, 'verified', { task: what, by, note: 'approved by a person' });
    return work;
  }
  if (!acceptIndex(work).has(what)) throw new Error(`nothing called ${what} to approve`);
  (work.human_checks ||= []).push({ id: what, by, at: now() });
  logEv(work, 'approved', { by, note: what });
  return work;
}

/** Record a decision. Owner-only classes need the owner; anything else the agent decides and logs. */
export function decide(work, id, { question, choice = null, kind, by = 'agent', why = '' }) {
  let d = (work.decisions ||= []).find((x) => x.id === id);
  if (!d) { d = { id, question: question || '', kind: kind || 'reversible', choice: null }; work.decisions.push(d); }
  if (question) d.question = question;
  if (kind) d.kind = kind;
  const ownerOnly = (work.authority?.owner_only || OWNER_ONLY_DEFAULT).includes(d.kind);
  if (choice != null) {
    if (ownerOnly && !isOwner(work, by)) throw new Error(`${id} is a ${d.kind} decision: only the owner (${work.owner}) decides it`);
    Object.assign(d, { choice, by, at: now(), why });
    logEv(work, 'decided', { by, note: `${id}: ${choice}` });
  }
  return work;
}

export function addCost(work, { task = null, usd = null, tokens = null, by = 'agent' }) {
  (work.costs ||= []).push({ at: now(), task, usd: usd == null ? null : Number(usd), tokens: tokens == null ? null : Number(tokens), by });
  return work;
}

function assertReconcilable(work) {
  const errors = validate(work);
  if (errors.length) throw new Error(`plan has problems: ${errors[0].msg}`);
  const pinned = pinProblems(work);
  if (pinned.length) throw new Error(pinned[0]);
}

/** Run every acceptance check of every must requirement, changing nothing. Slow; `reconcile` records the result. */
export function runAcceptance(work, { cwd, timeoutMs, exec, draft = false } = {}) {
  if (!draft) assertReconcilable(work); // `draft`: just look (shadow mode), even at a plan that is not approved yet
  const results = [];
  for (const r of work.requirements || []) {
    if (r.must === false) continue;
    for (const a of r.accept || []) {
      if (a.run) { const j = judge(a, cwd, timeoutMs, exec); results.push({ accept: a.id, requirement: r.id, ok: j.ok, exit: j.exit, tail: j.ok ? undefined : j.tail }); }
      else results.push({ accept: a.id, requirement: r.id, human: true, ok: (work.human_checks || []).some((h) => h.id === a.id && isOwner(work, h.by)) });
    }
  }
  // The outcome does not count if it was reached by changing a protected file or one outside the scope (a parked
  // task's change stays in the checkout).
  const bad = outOfScope(changedFiles(cwd, work.base, exec), work.scope?.allow, work.scope?.protect);
  if (bad.length) results.push({ accept: 'scope', requirement: null, ok: false, tail: `changed outside the scope or protected: ${bad.slice(0, 5).join(', ')}` });
  return results;
}

/**
 * Goal reconciliation: run every acceptance check of every must requirement now. Done only if all pass and every
 * human acceptance has an owner's approval. A finished task list proves nothing by itself.
 */
export function reconcile(work, { cwd, timeoutMs, exec, results = null } = {}) {
  results ??= runAcceptance(work, { cwd, timeoutMs, exec });
  assertReconcilable(work); // again at record time: the file may have changed while the checks ran
  pinChecks(work);
  const failing = results.filter((x) => !x.ok).map((x) => x.accept);
  const unfinished = (work.tasks || []).filter((t) => !['verified', 'parked'].includes(t.state)).map((t) => t.id);
  const ok = failing.length === 0 && unfinished.length === 0;
  const rec = { at: now(), commit: gitHead(cwd, exec), ok, failing, unfinished, results };
  (work.reconciliations ||= []).push(rec);
  if (ok) { work.status = 'done'; logEv(work, 'done'); } else logEv(work, 'reconcile-failed', { note: [...failing, ...unfinished].join(', ') });
  return rec;
}

// ---- integrity (the CI gate) ----------------------------------------------------------------------------------------

/**
 * Problems a CI job should fail on: an unexecutable plan, a task marked verified with no passing evidence from its
 * current check, a done initiative without a passing reconciliation for its current requirements. With `rerun`, every
 * verified task's check and every automated acceptance check is run again at this commit.
 */
export function integrity(work, { cwd, rerun = false, timeoutMs, exec } = {}) {
  const problems = [...validate(work), ...pinProblems(work).map((msg) => ({ msg }))].map((x) => `${work.id}: ${x.msg}`);
  const accept = acceptIndex(work);
  for (const t of work.tasks || []) {
    if (t.state !== 'verified') continue;
    const check = t.verify?.accept ? accept.get(t.verify.accept) : t.verify;
    const human = check?.human && !check?.run;
    const good = (t.evidence || []).filter((e) => e.ok && (human ? true : e.check === check?.run));
    if (!good.length) problems.push(`${work.id}/${t.id}: marked verified without passing evidence from its current check`);
    if (human && !(t.evidence || []).some((e) => e.human && isOwner(work, e.by))) problems.push(`${work.id}/${t.id}: human check without the owner's approval`);
    if (t.review && !(t.reviews || []).some((r) => r.pass && r.by !== t.builder)) problems.push(`${work.id}/${t.id}: needs an independent review`);
    if (rerun && check?.run) { const j = judge(check, cwd, timeoutMs, exec); if (!j.ok) problems.push(`${work.id}/${t.id}: check fails now (exit ${j.exit})${j.tail ? `\n    ${j.tail.split('\n').slice(-3).join('\n    ')}` : ''}`); }
  }
  // What the checks run must be what the plan started from: a passing command proves nothing if its test was edited.
  const guarded = work.scope?.protect || [];
  if (cwd && guarded.length && work.base) {
    if (git(cwd, ['cat-file', '-e', `${work.base}^{commit}`], exec).status !== 0) problems.push(`${work.id}: cannot compare protected files: the plan's base ${String(work.base).slice(0, 8)} is not in this clone (fetch the full history)`);
    else {
      const bad = outOfScope(changedFiles(cwd, work.base, exec), [], guarded);
      if (bad.length) problems.push(`${work.id}: protected files changed since the plan's base: ${bad.slice(0, 5).join(', ')}`);
    }
  }
  if (work.status === 'done') {
    const last = (work.reconciliations || []).at(-1);
    if (!last || !last.ok) problems.push(`${work.id}: marked done without a passing reconciliation`);
    if (work.tier === 'complex' && !approvalValid(work)) problems.push(`${work.id}: done, but requirements changed after approval`);
    if (rerun) {
      for (const r of work.requirements || []) for (const a of (r.must === false ? [] : r.accept || [])) {
        if (a.run) { const j = judge(a, cwd, timeoutMs, exec); if (!j.ok) problems.push(`${work.id}: acceptance ${a.id} fails now (exit ${j.exit})`); }
      }
    }
  }
  return problems;
}

// ---- summaries ------------------------------------------------------------------------------------------------------

export function summary(work) {
  const counts = {};
  for (const t of work.tasks || []) counts[t.state || 'todo'] = (counts[t.state || 'todo'] || 0) + 1;
  const n = next(work);
  const c = Object.entries(counts).map(([k, v]) => `${v} ${k}`).join(', ') || 'no tasks';
  const lines = [`${work.id} [${work.tier}, ${work.status}] ${(work.requirements || []).length} requirement(s); tasks: ${c}; spent $${spent(work).toFixed(2)}`,
    `next: ${n.action}${n.task ? ` ${n.task}` : ''} (${n.reason})`];
  if (n.errors?.length) lines.push(...n.errors.slice(0, 5).map((x) => `  - [${x.code}] ${x.msg}`));
  const ownerOnly = work.authority?.owner_only || OWNER_ONLY_DEFAULT;
  const open = (work.decisions || []).filter((d) => d.choice == null && ownerOnly.includes(d.kind));
  if (open.length) lines.push(...open.map((d) => `  owner decision ${d.id} (${d.kind}): ${d.question}`));
  const waiting = (work.tasks || []).filter((t) => t.state === 'awaiting');
  if (waiting.length) lines.push(...waiting.map((t) => `  awaiting the owner: ${t.id} ${t.title}`));
  if (n.failing?.length) lines.push(`  failing acceptance: ${n.failing.join(', ')}`);
  return lines.join('\n');
}

/** The brief a fresh builder gets: the task, why it exists, how it is checked. Nothing else. */
export function packet(work, id) {
  const t = findTask(work, id);
  const reqs = (work.requirements || []).filter((r) => (t.traces || []).includes(r.id));
  const check = t.verify?.accept ? acceptIndex(work).get(t.verify.accept) : t.verify;
  return [
    `Initiative: ${work.id}: ${work.intent}`,
    `Task ${t.id}: ${t.title}`,
    t.detail ? `Detail: ${t.detail}` : null,
    reqs.length ? `Serves: ${reqs.map((r) => `${r.id} ${r.text}`).join('; ')}` : `Prerequisite for ${(t.prereq_for || []).join(', ')}: ${t.why}`,
    t.files?.length ? `Files: ${t.files.join(', ')}` : null,
    work.scope?.allow?.length ? `Scope: change only ${work.scope.allow.join(', ')}` : null,
    work.scope?.protect?.length ? `Protected, never change: ${work.scope.protect.join(', ')}` : null,
    `Done when: ${check?.run ? `\`${check.run}\` passes${check.expect ? ` and prints /${check.expect}/` : ''}` : `a person confirms: ${check?.human}`}`,
    t.last_failure ? `PREVIOUS ATTEMPT FAILED: ${t.last_failure}. Fix the cause; do not repeat the same approach.` : null,
    'Rules: test first where the check is code; before writing new code, reuse what the codebase, the standard library or an installed dependency already has, and add nothing the task does not need; do not edit the check, the tests it runs, or .work/; commit your change; reply in at most 10 lines, naming anything you skipped and any risk.',
  ].filter(Boolean).join('\n');
}
