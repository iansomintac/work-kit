// The one continuation loop. `wk run` uses it with a process launcher (claude -p, codex exec, any command); the
// Yunagi Hours service uses it with its own session adapters. Nothing here keeps state in memory between steps: every
// step re-reads .work/<id>.json, so killing the loop at any point and starting it again continues the work.
//
// One driver per initiative (a lock); every state change is a locked read-modify-write; each builder is recorded
// before it is launched; with `parallel` > 1, independent tasks are built at once, each in its own git worktree, and
// merged one at a time; with `dispatch: false` the loop only reports (shadow mode).
import { spawnSync } from 'node:child_process';
import { chmodSync, chownSync, mkdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import * as W from './work.mjs';

export const EXIT = { done: 0, owner: 2, stopped: 3, busy: 4 };

// The command for each agent, and the environment names it needs beyond the base allowlist (workerEnv in work.mjs).
export const AGENT_PRESETS = {
  claude: { argv: ['claude', '-p', '--permission-mode', 'acceptEdits', '--output-format', 'json'], pass: ['ANTHROPIC_*', 'CLAUDE_*', 'CLAUDECODE', 'ANTHROPIC_API_KEY', 'ANTHROPIC_AUTH_TOKEN', 'CLAUDE_CODE_OAUTH_TOKEN', 'CLAUDE_SESSION_INGRESS_TOKEN_FILE'] },
  codex: { argv: ['codex', 'exec', '--sandbox', 'workspace-write', '-'], pass: ['OPENAI_*', 'CODEX_*', 'OPENAI_API_KEY', 'CODEX_API_KEY'] },
};

export const prompts = {
  builder: (w, t) => `${W.packet(w, t)}\n\nYou are the builder for this one task. Do it, commit it, and stop. Do not run wk verify or edit .work/: the driver verifies.`,
  reviewer: (w, t, actor) => `Independent review of task ${t} in initiative ${w.id} (you did not build it).\n${W.packet(w, t)}\n\nRead the change (git log and diff since ${w.base || 'the base'}). Then run exactly one of:\n  wk review ${t} --pass --by ${actor} --note "<why>"\n  wk review ${t} --fail --by ${actor} --note "<what is wrong>"`,
  decider: (w, n, actor) => `Initiative ${w.id} waits on decisions you may make yourself: ${n.decisions.map((id) => { const d = w.decisions.find((x) => x.id === id); return `${id} (${d.question})`; }).join('; ')}.\nChoose the option that best serves the requirements, then record each: wk decide <id> --choice "<choice>" --why "<one line>" --by ${actor}`,
  planner: (w, n) => `Plan initiative ${w.id} in .work/${w.id}.json, following the work skill: define done (asks, requirements with acceptance checks) before deriving only the tasks needed to meet it.\nIntent: ${w.intent}\nNow: ${n.reason}${n.errors?.length ? `\n${n.errors.map((e) => `- [${e.code}] ${e.msg}`).join('\n')}` : ''}${n.failing?.length ? `\nFailing acceptance: ${n.failing.join(', ')}: add tasks that trace the requirements these belong to.` : ''}\nEdit only the definition (asks, requirements, tasks), never state, evidence or approval. Stop when \`wk validate --id ${w.id}\` passes, or when the requirements are ready for the owner's approval.`,
};

// ---- separate worker user -------------------------------------------------------------------------------------------

/** The user agents and checks run as, or null for the driver's own. Switching user needs a driver running as root. */
export function workerUser(uid, gid, current = process.getuid?.()) {
  if (uid == null || uid === '') return null;
  const u = Number(uid);
  if (!Number.isInteger(u) || u <= 0) throw new Error('worker user: a numeric user id other than root');
  if (current !== 0) throw new Error('a separate worker user needs the driver to run as root: it switches user for every agent and check');
  return { uid: u, gid: gid == null || gid === '' ? u : Number(gid) };
}

/**
 * Give the checkout to the worker and keep .work/ for the driver. The top folder stays the driver's with the sticky
 * bit, so the worker can create and change files but cannot replace .work/. POSIX only.
 */
export function handOver(root, user) {
  const me = process.getuid();
  const work = W.workDir(root);
  const home = join(work, '.local', 'home');
  mkdirSync(join(work, '.local', 'wt'), { recursive: true });
  mkdirSync(home, { recursive: true });
  spawnSync('find', [root, '-mindepth', '1', '-path', work, '-prune', '-o', '-exec', 'chown', '-h', `${user.uid}:${user.gid}`, '{}', '+']);
  spawnSync('chown', ['-R', `${me}`, work]);
  spawnSync('chmod', ['-R', 'go-w', work]);
  spawnSync('chown', ['-R', `${user.uid}:${user.gid}`, join(work, '.local', 'wt'), home]);
  chownSync(root, me, user.gid);
  chmodSync(root, 0o1775);
  return home;
}

// ---- worktrees for parallel builders --------------------------------------------------------------------------------

const wtDir = (root, id, task) => join(W.workDir(root), '.local', 'wt', `${id}-${task}`);
const branchOf = (id, task) => `wk/${id}/${task}`;

function dropWorktree(root, id, task, exec) {
  W.git(root, ['worktree', 'remove', '--force', wtDir(root, id, task)], exec);
  rmSync(wtDir(root, id, task), { recursive: true, force: true });
  W.git(root, ['worktree', 'prune'], exec);
  W.git(root, ['branch', '-D', branchOf(id, task)], exec);
}

const mine = new Set(); // branches this process created

function addWorktree(root, id, task, exec) {
  const b = branchOf(id, task);
  // A branch of that name this process did not make, holding commits the checkout lacks, is somebody's work: keep it.
  if (!mine.has(b) && W.git(root, ['rev-parse', '--verify', '-q', `refs/heads/${b}`], exec).status === 0 && W.git(root, ['merge-base', '--is-ancestor', b, 'HEAD'], exec).status !== 0) {
    W.git(root, ['branch', '-m', b, `backup/${b}-${Date.now()}`], exec);
  }
  mine.add(b);
  dropWorktree(root, id, task, exec);
  const r = W.git(root, ['worktree', 'add', '-q', '-B', b, wtDir(root, id, task), 'HEAD'], exec);
  return r.status === 0 ? wtDir(root, id, task) : null;
}

/** Bring a verified task's branch into the checkout. Returns the reason it could not land, or null. */
function land(root, id, task, exec) {
  const dir = wtDir(root, id, task);
  const who = W.git(root, ['config', 'user.email'], exec).status === 0 ? [] : ['-c', 'user.name=wk', '-c', 'user.email=wk@localhost'];
  // Whatever the builder left uncommitted is committed here; if that fails, the work must not be dropped as "landed".
  const staged = W.git(dir, ['add', '-A'], exec).status === 0;
  if (staged && W.git(dir, ['diff', '--cached', '--quiet'], exec).status !== 0) W.git(dir, [...who, 'commit', '-q', '-m', `${task}: work the builder left uncommitted`], exec);
  if (!staged || W.git(dir, ['status', '--porcelain'], exec).stdout.trim()) return 'its work could not be committed in its worktree (git add or commit failed)';
  if (W.git(root, ['diff', '--name-only', `HEAD...${branchOf(id, task)}`, '--', '.work'], exec).stdout.trim()) return 'its branch changes .work/: state is the driver\'s to write';
  if (W.git(root, [...who, 'merge', '--no-edit', '-q', branchOf(id, task)], exec).status !== 0) {
    W.git(root, ['merge', '--abort'], exec);
    return 'its change does not merge with work that landed first';
  }
  return null;
}

// ---- the loop -------------------------------------------------------------------------------------------------------

/**
 * Drive an initiative until it is done or only the owner can move it.
 * @param {object} o
 * @param {string} o.root     repository root (holds .work/)
 * @param {string} o.id       initiative id
 * @param {(role: 'builder'|'reviewer'|'planner', prompt: string, env: Record<string,string>, at: {cwd: string}) => Promise<unknown>} o.runAgent
 *        start one fresh agent in `at.cwd` and resolve when it ends. Its result is ignored (the checks decide), except
 *        `{cost_usd}`, which is recorded against the budget.
 * @param {(line: string) => void} [o.log]
 * @param {number} [o.parallel]  builders at once (default 1). Above 1, each gets its own git worktree.
 * @param {boolean} [o.dispatch] false = shadow mode: report what would run and what is unmet; change nothing
 * @param {{env?: Record<string,string>, uid?: number, gid?: number}} [o.exec]  how checks (and the driver's git) run
 * @returns {Promise<{code: number, last: object}>} code 0 done, 2 the owner must act, 3 stopped (parked, budget, stuck), 4 another driver holds it
 */
export async function drive({ root, id, runAgent, log = () => {}, parallel = 1, dispatch = true, exec = null }) {
  if (!dispatch) return shadow({ root, id, log, parallel, exec });
  const release = W.lock(root, `${id}.run`);
  if (!release) return { code: EXIT.busy, last: { action: 'stop', reason: `another driver is running ${id} (.work/.local/${id}.run.lock)` } };
  try { return await loop({ root, id, runAgent, log, parallel, exec }); } finally { release(); }
}

function shadow({ root, id, log, parallel, exec }) {
  const w = W.loadWork(root, id);
  const n = W.next(w);
  log(`shadow: next is ${n.action}${n.task ? ` ${n.task}` : ''}: ${n.reason}`);
  const role = { review: 'reviewer', decide: 'planner', 'fix-plan': 'planner', gap: 'planner' }[n.action];
  for (const t of W.runnable(w, parallel)) log(`shadow: would dispatch builder ${t}`);
  if (role) log(`shadow: would dispatch ${role}${n.task ? ` ${n.task}` : ''}`);
  let unmet = null;
  try { unmet = W.runAcceptance(w, { cwd: root, exec, draft: true }).filter((x) => !x.ok).map((x) => x.accept); } catch (e) { log(`shadow: acceptance not run (${e.message})`); }
  if (unmet) log(`shadow: unmet: ${unmet.join(', ') || 'none'}`);
  return { code: EXIT.done, last: { action: 'shadow', would: n, unmet } };
}

async function loop({ root, id, runAgent, log, parallel, exec }) {
  let planRounds = 0;
  let serial = false; // set when a worktree could not be made: the rest of the run builds in the checkout
  let w = W.loadWork(root, id);
  const max = Number(w.budget?.max_iterations ?? W.DEFAULT_BUDGET.max_iterations);
  const save = (fn) => W.update(root, id, fn);
  // Each launch is told what it may spend: what is left of the budget, shared between the builders running at once.
  const allowance = (share = 1) => { const x = W.loadWork(root, id); const cap = x.budget?.max_cost_usd; return cap == null ? {} : { WK_BUDGET_USD: (Math.max(0, cap - W.spent(x)) / share).toFixed(2) }; };
  const launch = async (role, prompt, env, task, cwd = root, share = 1) => {
    let res;
    try { res = await runAgent(role, prompt, { WK_ID: id, WK_TASK: task || '', WK_ROOT: root, WK_ROLE: role, ...allowance(share), ...env }, { cwd }); } catch (e) { return { error: e.message }; }
    const usd = Number(res?.cost_usd);
    if (usd > 0) save((x) => W.addCost(x, { task: task || null, usd, by: env.WK_ACTOR }));
    return {};
  };
  // runAgent throwing means the agent never ran (not installed, not runnable by this user): stop and say so, and
  // count nothing against the task.
  const unstartable = (error) => ({ code: EXIT.stopped, last: { action: 'stop', reason: `the agent could not be started: ${error}. Nothing was counted against the tasks` } });
  for (let i = 1; ; i++) {
    w = W.loadWork(root, id);
    const n = W.next(w);
    log(`[${i}] ${n.action}${n.task ? ` ${n.task}` : ''}: ${n.reason}`);
    if (n.action === 'done') return { code: EXIT.done, last: n };
    if (n.action === 'approve-requirements' || n.action === 'ask-owner') return { code: EXIT.owner, last: n };
    if (n.action === 'stop') return { code: EXIT.stopped, last: n };
    if (i > max) return { code: EXIT.stopped, last: { action: 'stop', reason: `budget: ${max} iterations` } };
    if (n.action === 'reconcile') {
      const results = W.runAcceptance(w, { cwd: root, exec });
      const rec = save((x) => W.reconcile(x, { cwd: root, exec, results }));
      log(`reconcile: ${rec.ok ? 'outcome met' : `failing ${[...rec.failing, ...rec.unfinished].join(', ')}`}`);
      continue;
    }
    // Planning, decisions and reviews write .work/, which a separate worker user may not: say so and stop.
    if (exec?.uid != null && ['decide', 'fix-plan', 'gap', 'review'].includes(n.action)) {
      return { code: EXIT.stopped, last: { action: 'stop', reason: `separate-user mode builds only: "${n.action}" writes .work/, which the worker user may not. Run this step without --worker-uid, then start again` } };
    }
    const planning = (actor) => (save((x) => W.dispatchPlan(x, { by: actor })).stopped ? { code: EXIT.stopped, last: { action: 'stop', reason: 'planning was interrupted too often: each run was killed while the planner worked' } } : null);
    const planned = (extra = () => {}) => save((x) => { delete x.run; x.interrupted = 0; extra(x); });
    if (n.action === 'decide') {
      if (++planRounds > 2) return { code: EXIT.stopped, last: { action: 'stop', reason: `decisions ${n.decisions.join(', ')} were not recorded` } };
      const actor = `decider-${i}`;
      const halt = planning(actor);
      if (halt) return halt;
      const ran = await launch('planner', prompts.decider(w, n, actor), { WK_ACTOR: actor });
      planned();
      if (ran.error) return unstartable(ran.error);
      continue;
    }
    if (n.action === 'fix-plan' || n.action === 'gap') {
      if (++planRounds > 2) return { code: EXIT.stopped, last: { action: 'stop', reason: 'two planning rounds left the plan invalid' } };
      const actor = `planner-${i}`;
      const halt = planning(actor);
      if (halt) return halt;
      const ran = await launch('planner', prompts.planner(w, n), { WK_ACTOR: actor });
      if (ran.error) { planned(); return unstartable(ran.error); }
      planned((x) => { (x.log ||= []).push({ at: new Date().toISOString(), event: 'task-added', by: actor }); });
      continue;
    }
    planRounds = 0;
    if (n.action === 'review') {
      const actor = `reviewer-${n.task}-${i}`;
      if (save((x) => W.dispatch(x, n.task, { by: actor, role: 'reviewer' })).parked) { log(`${n.task}: parked (interrupted too often)`); continue; }
      const ran = await launch('reviewer', prompts.reviewer(w, n.task, actor), { WK_ACTOR: actor }, n.task);
      if (ran.error) { save((x) => { delete x.tasks.find((y) => y.id === n.task).run; }); return unstartable(ran.error); }
      save((x) => { const t = x.tasks.find((y) => y.id === n.task); delete t.run; if (t.state === 'review') W.review(x, n.task, { by: actor, pass: false, note: 'the reviewer gave no verdict' }); });
      continue;
    }
    // start or resume: record each builder, launch them (one, or several in worktrees), then run the checks here.
    // Worktrees start from the last commit, so work nobody committed would be missing from them: then build one at a time.
    const loose = parallel > 1 && W.git(root, ['status', '--porcelain'], exec).stdout.split('\n').some((l) => l && !l.slice(3).startsWith('.work/'));
    if (loose) log('uncommitted work in the checkout: building one at a time');
    const jobs = [];
    for (const task of W.runnable(w, serial || loose ? 1 : parallel)) {
      const actor = `builder-${task}-${i}`;
      const d = save((x) => W.dispatch(x, task, { by: actor }));
      if (d.parked) log(`${task}: parked (interrupted too often)`); else jobs.push({ task, actor, cwd: root });
    }
    const apart = jobs.length > 1;
    w = W.loadWork(root, id);
    await Promise.all(jobs.map(async (j) => {
      if (apart) j.cwd = addWorktree(root, id, j.task, exec);
      if (j.cwd) j.error = (await launch('builder', prompts.builder(w, j.task), { WK_ACTOR: j.actor }, j.task, j.cwd, jobs.length)).error;
    }));
    let dead = null;
    for (const j of jobs) { // one at a time: check, land, record
      if (j.error || !j.cwd) { // the agent never started, or no worktree could be made (no commit yet, say): not the task's fault, so no attempt is counted
        if (j.error) { dead = j.error; if (apart) dropWorktree(root, id, j.task, exec); }
        else { serial = true; log(`${j.task}: could not create a git worktree; building one at a time from here`); } // build in the checkout from now on
        save((x) => { delete x.tasks.find((y) => y.id === j.task).run; });
        continue;
      }
      let result = W.runTaskCheck(W.loadWork(root, id), j.task, { cwd: j.cwd, exec });
      if (apart) {
        const refused = result.ok ? land(root, id, j.task, exec) : null;
        if (refused) result = { ...result, ok: false, reason: refused, ev: { ...result.ev, ok: false } };
        dropWorktree(root, id, j.task, exec);
      }
      const v = save((x) => {
        const t = x.tasks.find((y) => y.id === j.task);
        if (t.state !== 'doing') { (x.log ||= []).push({ at: new Date().toISOString(), event: 'tamper', task: t.id, note: `builder left state ${t.state}; reset` }); t.state = 'doing'; }
        return W.verify(x, j.task, { cwd: root, by: 'wk', result });
      });
      log(`verify ${j.task}: ${v.ok ? 'pass' : `fail (${v.reason})`} -> ${v.state}`);
    }
    if (dead) return unstartable(dead);
  }
}
