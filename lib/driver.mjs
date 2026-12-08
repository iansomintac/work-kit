// The one continuation loop. `wk run` uses it with a process launcher (claude -p, codex exec, any command); the
// Yunagi Hours service uses it with its own session adapters. Nothing here keeps state in memory between steps: every
// step re-reads .work/<id>.json, so killing the loop at any point and starting it again continues the work.
//
// One driver per initiative (a lock); every state change is a locked read-modify-write; each builder is recorded
// before it is launched; with `parallel` > 1, independent tasks are built at once, each in its own git worktree, and
// merged one at a time; with `dispatch: false` the loop only reports (shadow mode).
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { chmodSync, chownSync, closeSync, constants, existsSync, fstatSync, lchownSync, mkdirSync, mkdtempSync, openSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import * as W from './work.mjs';

export const EXIT = { done: 0, owner: 2, stopped: 3, busy: 4 };

// The command for each agent, and the environment names it needs beyond the base allowlist (workerEnv in work.mjs).
export const AGENT_PRESETS = {
  claude: { argv: ['claude', '-p', '--permission-mode', 'acceptEdits', '--output-format', 'json'], pass: ['ANTHROPIC_*', 'CLAUDE_*', 'CLAUDECODE', 'ANTHROPIC_API_KEY', 'ANTHROPIC_AUTH_TOKEN', 'CLAUDE_CODE_OAUTH_TOKEN', 'CLAUDE_SESSION_INGRESS_TOKEN_FILE'] },
  codex: { argv: ['codex', 'exec', '--sandbox', 'workspace-write', '-'], pass: ['OPENAI_*', 'CODEX_*', 'OPENAI_API_KEY', 'CODEX_API_KEY'] },
};

/**
 * The command for a preset agent on this launch, or null when `agent` is the user's own command. Claude is told what
 * is left of the budget, and is given the folder of its result file: headless, it may write only in folders it was
 * given (seen live: a planner refused both the write and every shell command that would have read WK_OUT).
 */
export function agentArgv(agent, env = {}) {
  const preset = AGENT_PRESETS[agent];
  if (!preset) return null;
  const argv = [...preset.argv];
  if (agent === 'claude' && env.WK_BUDGET_USD) argv.push('--max-budget-usd', env.WK_BUDGET_USD);
  if (agent === 'claude' && env.WK_OUT) argv.push('--add-dir', dirname(env.WK_OUT));
  return argv;
}

export const prompts = {
  builder: (w, t) => `${W.packet(w, t)}\n\nYou are the builder for this one task. Do it and stop. Change files with your file-editing tools: where you run, a shell command (a test, a redirect into a file, git) may be refused, and a refused command has done nothing. Commit if you can; what you leave uncommitted the driver commits. Do not run wk verify or edit .work/: the driver verifies.`,
  reviewer: (w, t) => `Independent review of task ${t} in initiative ${w.id} (you did not build it).\n${W.packet(w, t)}\n\nRead the change (git log and diff since ${w.base || 'the base'}). ${REPORT}\n  {"verdict": "pass" or "fail", "note": "<why, or what is wrong>"}`,
  planReviewer: (w, n) => `Independent review of the plan in .work/${w.id}.json (you did not write it; read only that file and what it names).\nIntent: ${w.intent}\nNot yet reviewed: ${n.tasks.join(', ')}.\nFor each task: would its requirement really go unmet without it (is its "why" true)? Is any task a repeat of another, or work nobody asked for? Is anything the asks need missing from the requirements or the tasks? Could a check pass while its requirement is false? Judge the tasks, the requirements and their checks: open decisions are not the plan's to settle, so raise none, and every finding must be something a planner can change. ${REPORT}\n  {"verdict": "pass" or "fail", "findings": ["<one concrete problem each; empty when passing>"]}`,
  decider: (w, n) => `Initiative ${w.id} waits on decisions you may make yourself: ${n.decisions.map((id) => { const d = w.decisions.find((x) => x.id === id); return `${id} (${d.question})`; }).join('; ')}.\nChoose the option that best serves the requirements. ${REPORT}\n  {"decisions": [{"id": "<id>", "choice": "<choice>", "why": "<one line>"}]}`,
  planner: (w, n) => `Plan initiative ${w.id}, following the work skill: define done (asks, requirements with acceptance checks) before deriving only the tasks needed to meet it. The plan so far is in .work/${w.id}.json: read it, do not edit it.\nIntent: ${w.intent}\nNow: ${n.reason}${n.errors?.length ? `\n${n.errors.map((e) => `- [${e.code}] ${e.msg}`).join('\n')}` : ''}${n.failing?.length ? `\nFailing acceptance: ${n.failing.join(', ')}: add tasks that trace the requirements these belong to.` : ''}\n${REPORT} Send only what you add or change:\n  {"asks": [{"id", "text", "covered_by": ["R1"]}], "requirements": [{"id", "must": true, "text", "accept": [{"id": "R1.a", "run": "<command that exits 0 only when true>"}]}],\n   "tasks": [{"id", "title", "traces": ["R1"], "why": "<why R1 needs this task>", "depends": [], "verify": {"accept": "R1.a"}, "review": true, "needs": ["D1"]}], "remove": ["<task id>"]}\n("review": true when the work must be read by an independent reviewer before it counts; "needs" names open decisions the task waits on; leave both out otherwise.) Whatever you do not send is kept as it is; a task you send replaces that task whole, so repeat its "review" and "needs". Change only what the problems above call for. Leave out asks and requirements unless you are defining or changing them: changing them sends them back to the owner for approval. Tasks already built or verified cannot be changed.`,
};
const REPORT = 'Change nothing in .work/ and run no wk command that records anything: write your result as JSON to the result file (its path is the last line of this message, and in the environment variable WK_OUT), in exactly this shape:';

// ---- results handed to the controller ---------------------------------------------------------------------------------
// Planners, reviewers and deciders do not write state: they leave a small JSON file and the loop, which alone writes
// .work/, validates and records it. That holds in every mode, so a separate worker user can plan and review too.

function outbox(root, exec) {
  // In the system's temporary folder: an agent in a sandbox can write there (Codex's workspace-write counts /tmp as
  // workspace and makes the checkout's .git read-only), a separate worker user cannot rename it away (the folder
  // above is not the worker's), and it is never part of the checkout.
  const dir = mkdtempSync(join(process.platform !== 'win32' && existsSync('/tmp') ? '/tmp' : tmpdir(), 'wk-out-'));
  if (exec?.uid != null) lchownSync(dir, exec.uid, exec.gid ?? exec.uid); // never through a link
  return join(dir, 'result.json');
}
/** Read what an agent left: a regular file (never a link), the agent's own, small, and JSON. Anything else is no result. */
function collect(file, exec) {
  let fd = null;
  try {
    // Never follow a link, and never wait: a named pipe left in the file's place would otherwise hold the loop forever.
    fd = openSync(file, constants.O_RDONLY | (constants.O_NOFOLLOW || 0) | (constants.O_NONBLOCK || 0));
    const st = fstatSync(fd);
    if (!st.isFile() || st.size > 262144 || (exec?.uid != null && st.uid !== exec.uid)) return null;
    const v = JSON.parse(readFileSync(fd, 'utf8'));
    return v && typeof v === 'object' && !Array.isArray(v) ? v : null;
  } catch { return null; } finally {
    if (fd != null) closeSync(fd);
    rmSync(dirname(file), { recursive: true, force: true });
  }
}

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

const author = (cwd, exec) => (W.git(cwd, ['config', 'user.email'], exec).status === 0 ? [] : ['-c', 'user.name=wk', '-c', 'user.email=wk@localhost']);
/**
 * Commit what a builder left uncommitted. Not every builder may commit: a headless Claude needs an allow rule for
 * `git commit`, and Codex's sandbox makes .git read-only. The state the loop records must describe committed work.
 */
const literal = (path) => `:(literal)${path}`;
/** Commit these paths. `unstaged`: the ones with something `git add` has yet to take. A path whose change is staged
 *  whole (a builder's `git rm`) is at neither place `git add` looks, and git refuses a path that matches nothing. */
function commitLoose(dir, task, exec, paths = ['.'], unstaged = paths) {
  if (!paths.length) return true;
  if (unstaged.length && W.git(dir, ['add', '-A', '--', ...unstaged], exec).status !== 0) return false;
  const staged = W.git(dir, ['diff', '--cached', '--name-only', '--no-renames', '-z', '--', ...paths], exec);
  if (staged.status !== 0) return false;
  const names = staged.stdout.split('\0').filter(Boolean).map(literal);
  if (!names.length) return true;
  // Only these paths: whatever else is staged (a builder may have staged a change under .work/) is not committed.
  return W.git(dir, [...author(dir, exec), 'commit', '-q', '-m', `${task}: work the builder left uncommitted`, '--', ...names], exec).status === 0;
}
/** What is loose in a checkout outside .work/: each path with its status and, where the file is there, its size and time. */
function looseFiles(cwd, exec) {
  const found = new Map();
  for (const entry of W.git(cwd, ['status', '--porcelain', '-z', '--no-renames', '--untracked-files=all'], exec).stdout.split('\0')) {
    const path = entry.slice(3);
    if (!path || path.startsWith('.work/')) continue;
    let at = '';
    try { const s = statSync(join(cwd, path)); at = `${s.size}:${s.mtimeMs}`; } catch { /* deleted */ }
    found.set(path, `${found.get(path) || ''}${entry.slice(0, 2)}:${at};`); // a path can be listed twice: removed and staged, then written again
  }
  return found;
}

/** Bring a verified task's branch into the checkout. Returns the reason it could not land, or null. */
function land(root, id, task, exec) {
  const dir = wtDir(root, id, task);
  const who = author(root, exec);
  // Whatever the builder left uncommitted is committed here; if that fails, the work must not be dropped as "landed".
  if (!commitLoose(dir, task, exec, ['.']) || W.git(dir, ['status', '--porcelain'], exec).stdout.trim()) return 'its work could not be committed in its worktree (git add or commit failed)';
  if (W.git(root, ['diff', '--name-only', `HEAD...${branchOf(id, task)}`, '--', '.work'], exec).stdout.trim()) return 'its branch changes .work/: state is the driver\'s to write';
  if (W.git(root, [...who, 'merge', '--no-edit', '-q', branchOf(id, task)], exec).status !== 0) {
    W.git(root, ['merge', '--abort'], exec);
    return 'its change does not merge with work that landed first';
  }
  return null;
}

/**
 * Commit the state file, so a clone of the branch (another machine, a cloud routine) can continue from it. With
 * `push`, also send the branch to origin: never the default branch, and with the driver's own credentials and hooks.
 */
function checkpoint(root, id, exec, o) {
  const { push, log, told } = o;
  const rel = `.work/${id}.json`;
  if (W.gitHead(root, exec) == null) return null; // nothing committed yet: the first builder's commit carries the state
  if (W.git(root, ['status', '--porcelain', '--', rel], exec).stdout.trim()) {
    const who = W.git(root, ['config', 'user.email'], exec).status === 0 ? [] : ['-c', 'user.name=wk', '-c', 'user.email=wk@localhost'];
    W.git(root, ['add', '--', rel], exec);
    W.git(root, [...who, 'commit', '-q', '-m', `wk: ${id} state`, '--', rel], exec);
  }
  if (!push) return null;
  const say = (line) => { if (!told.has(line)) { told.add(line); log(line); } };
  // A push runs the repository's hooks and git settings as whoever pushes. With a separate worker user those are the
  // worker's to write, and the pusher would be the driver (root): never.
  if (exec?.uid != null) return say('not pushing: with a separate worker user the git hooks and settings of this checkout are the worker\'s to write. Push from outside the run');
  const branch = W.git(root, ['rev-parse', '--abbrev-ref', 'HEAD'], exec).stdout.trim();
  if (!branch || branch === 'HEAD') return say('not pushing: no branch is checked out');
  if (o.defaultBranch === undefined) { // the remote is the one that knows; asked once a run
    const r = spawnSync('git', ['ls-remote', '--symref', 'origin', 'HEAD'], { cwd: root, encoding: 'utf8', timeout: 30000 });
    o.defaultBranch = r.status === 0 ? (/^ref: refs\/heads\/(\S+)\s+HEAD/m.exec(r.stdout) || [])[1] ?? null : null;
  }
  if (o.defaultBranch == null) return say('not pushing: could not ask origin which branch is the default; the state is committed here');
  if (['main', 'master', o.defaultBranch].includes(branch)) return say(`not pushing: ${branch} is the default branch; the state is committed here`);
  const r = spawnSync('git', ['-c', `safe.directory=${root}`, 'push', '-q', 'origin', `HEAD:refs/heads/${branch}`], { cwd: root, encoding: 'utf8' });
  if (r.status === 0) return null;
  // Refused because the remote is ahead: another machine has driven this branch. One host drives a branch at a time.
  // (A push the remote refuses for its own reasons, a hook or a protected branch, says "[remote rejected]": not this.)
  if (/non-fast-forward|fetch first/.test(r.stderr || '')) return `origin/${branch} has commits this checkout lacks: another machine has been driving this branch. Only one host drives a branch at a time: pull, then run again`;
  say(`push failed (${(r.stderr || '').trim().split('\n').pop()}); the state is committed here`);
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
 * @param {boolean} [o.commit]  commit the state file after each step (default true), so a clone can continue
 * @param {boolean} [o.push]    also push the branch after each step (default false); the default branch is never pushed
 * @param {number} [o.retryWaitMs]  first wait after an agent fails without changing anything (default 10 s, doubling, at most 5 min)
 * @returns {Promise<{code: number, last: object}>} code 0 done, 2 the owner must act, 3 stopped (parked, budget, stuck), 4 another driver holds it
 */
export async function drive({ root, id, runAgent, log = () => {}, parallel = 1, dispatch = true, exec = null, retryWaitMs = 10000, commit = true, push = false, reap = null }) {
  if (!dispatch) return shadow({ root, id, log, parallel, exec });
  const release = W.lock(root, `${id}.run`);
  if (!release) return { code: EXIT.busy, last: { action: 'stop', reason: `another driver is running ${id} (.work/.local/${id}.run.lock)` } };
  const left = reap ? reap() : 0; // only the holder of the lock may do this: anything still running belongs to a driver that died
  if (left) log(`stopped ${left} agent${left === 1 ? '' : 's'} left running by a driver that was killed`);
  const save = commit ? { push, log, told: new Set() } : null;
  const keep = () => (save ? checkpoint(root, id, exec, save) : null);
  // Ctrl-C ends the process without unwinding: what the run had recorded is still committed (not pushed) on the way out.
  const onExit = () => { if (save) checkpoint(root, id, exec, { ...save, push: false }); };
  process.on('exit', onExit);
  try { return await loop({ root, id, runAgent, log, parallel, exec, retryWaitMs, keep }); } finally { process.off('exit', onExit); keep(); release(); }
}

function shadow({ root, id, log, parallel, exec }) {
  const w = W.loadWork(root, id);
  const n = W.next(w);
  log(`shadow: next is ${n.action}${n.task ? ` ${n.task}` : ''}: ${n.reason}`);
  const role = { review: 'reviewer', 'review-plan': 'plan-reviewer', decide: 'planner', 'fix-plan': 'planner', gap: 'planner' }[n.action];
  for (const t of W.runnable(w, parallel)) log(`shadow: would dispatch builder ${t}`);
  if (role) log(`shadow: would dispatch ${role}${n.task ? ` ${n.task}` : ''}`);
  let unmet = null;
  try { unmet = W.runAcceptance(w, { cwd: root, exec, draft: true }).filter((x) => !x.ok).map((x) => x.accept); } catch (e) { log(`shadow: acceptance not run (${e.message})`); }
  if (unmet) log(`shadow: unmet: ${unmet.join(', ') || 'none'}`);
  return { code: EXIT.done, last: { action: 'shadow', would: n, unmet } };
}

async function loop({ root, id, runAgent, log, parallel, exec, retryWaitMs, keep }) {
  let planRounds = 0;
  let serial = false; // set when a worktree could not be made: the rest of the run builds in the checkout
  let w = W.loadWork(root, id);
  const max = Number(w.budget?.max_iterations ?? W.DEFAULT_BUDGET.max_iterations);
  const save = (fn) => W.update(root, id, fn);
  // Each launch is told what it may spend: what is left of the budget, shared between the builders running at once.
  const allowance = (share = 1) => { const x = W.loadWork(root, id); const cap = x.budget?.max_cost_usd; return cap == null ? {} : { WK_BUDGET_USD: (Math.max(0, cap - W.spent(x)) / share).toFixed(2) }; };
  const launch = async (role, prompt, env, task, cwd = root, share = 1) => {
    let res;
    const out = role === 'builder' ? null : outbox(root, exec);
    try { res = await runAgent(role, out ? `${prompt}\n\nResult file: ${out}` : prompt, { WK_ID: id, WK_TASK: task || '', WK_ROOT: root, WK_ROLE: role, ...(out ? { WK_OUT: out } : {}), ...allowance(share), ...env }, { cwd }); } catch (e) { if (out) collect(out, exec); return { error: e.message }; }
    const usd = Number(res?.cost_usd);
    if (usd > 0) save((x) => W.addCost(x, { task: task || null, usd, by: env.WK_ACTOR }));
    return { failed: res?.failed ? String(res.failed) : '', result: out ? collect(out, exec) : null };
  };
  // An agent that ends in error having changed nothing (a usage or rate limit, a lost connection) says nothing about
  // the task: count nothing against it, wait, try again, and after three in a row stop and say why.
  let stalls = 0;
  const stalled = async (failed) => {
    if (!failed) { stalls = 0; return null; }
    if (++stalls >= 3) return { code: EXIT.stopped, last: { action: 'stop', reason: `the agent failed ${stalls} times in a row without changing anything (${failed}). Nothing was counted against the tasks; run again when the agent works` } };
    const ms = Math.min(retryWaitMs * 2 ** (stalls - 1), 300000);
    log(`the agent failed without changing anything (${failed}); waiting ${Math.round(ms / 1000)} s, then trying again`);
    await new Promise((r) => setTimeout(r, ms));
    return null;
  };
  // What the checkout holds, down to the content of files that were already changed or untracked before the agent ran.
  const stamp = (cwd) => {
    const st = W.git(cwd, ['status', '--porcelain'], exec).stdout.split('\n').filter((l) => l && !l.slice(3).startsWith('.work/'));
    const diff = W.git(cwd, ['diff', 'HEAD', '--', '.', ':(exclude).work'], exec).stdout;
    const untracked = W.git(cwd, ['ls-files', '--others', '--exclude-standard'], exec).stdout.split('\n').filter((f) => f && !f.startsWith('.work/'))
      .map((f) => { try { const s = statSync(join(cwd, f)); return `${f}:${s.size}:${s.mtimeMs}`; } catch { return f; } });
    return createHash('sha256').update([W.gitHead(cwd, exec), ...st, diff, ...untracked].join('\n')).digest('hex');
  };
  // runAgent throwing means the agent never ran (not installed, not runnable by this user): stop and say so, and
  // count nothing against the task.
  const unstartable = (error) => ({ code: EXIT.stopped, last: { action: 'stop', reason: `the agent could not be started: ${error}. Nothing was counted against the tasks` } });
  for (let i = 1; ; i++) {
    const behind = keep(); // what the last step recorded is committed (and pushed) before the next one starts
    if (behind) return { code: EXIT.stopped, last: { action: 'stop', reason: behind } };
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
    const planning = (actor) => (save((x) => W.dispatchPlan(x, { by: actor })).stopped ? { code: EXIT.stopped, last: { action: 'stop', reason: 'planning was interrupted too often: each run was killed while the planner worked' } } : null);
    const planned = (extra = () => {}) => save((x) => { delete x.run; x.interrupted = 0; extra(x); });
    if (n.action === 'decide') {
      if (++planRounds > 2) return { code: EXIT.stopped, last: { action: 'stop', reason: `decisions ${n.decisions.join(', ')} were not recorded` } };
      const actor = `decider-${i}`;
      const halt = planning(actor);
      if (halt) return halt;
      const ran = await launch('planner', prompts.decider(w, n), { WK_ACTOR: actor });
      for (const d of Array.isArray(ran.result?.decisions) ? ran.result.decisions : []) {
        if (!n.decisions.includes(d?.id) || d.choice == null) continue; // only the decisions that were asked for
        try { save((x) => W.decide(x, d.id, { choice: String(d.choice), why: String(d.why || ''), by: actor })); } catch (e) { log(`decision ${d.id} not recorded: ${e.message}`); }
      }
      planned();
      if (ran.error) return unstartable(ran.error);
      if (ran.failed) planRounds--;
      const stop = await stalled(ran.failed);
      if (stop) return stop;
      continue;
    }
    if (n.action === 'fix-plan' || n.action === 'gap') {
      if (++planRounds > 2) return { code: EXIT.stopped, last: { action: 'stop', reason: 'two planning rounds left the plan invalid' } };
      const actor = `planner-${i}`;
      const halt = planning(actor);
      if (halt) return halt;
      const ran = await launch('planner', prompts.planner(w, n), { WK_ACTOR: actor });
      if (ran.error) { planned(); return unstartable(ran.error); }
      if (ran.failed) { planned(); planRounds--; } else {
        planned((x) => {
          if (!ran.result) { (x.log ||= []).push({ at: new Date().toISOString(), event: 'no-plan', by: actor }); return; }
          const { notes } = W.propose(x, ran.result, { by: actor });
          for (const note of notes) log(`plan: ${note}`);
        });
        if (!ran.result) log('the planner left no plan in WK_OUT');
      }
      const stop = await stalled(ran.failed);
      if (stop) return stop;
      continue;
    }
    if (n.action === 'review-plan') {
      const actor = `plan-reviewer-${i}`;
      const halted = planning(actor);
      if (halted) return halted;
      const ran = await launch('plan-reviewer', prompts.planReviewer(w, n), { WK_ACTOR: actor });
      planned();
      if (ran.error) return unstartable(ran.error);
      if (!ran.failed) {
        const verdict = ran.result?.verdict;
        const findings = Array.isArray(ran.result?.findings) ? ran.result.findings : [];
        const pr = save((x) => W.reviewPlan(x, { by: actor, pass: verdict === 'pass', findings: verdict === 'pass' ? [] : (findings.length ? findings : ['the plan reviewer gave no verdict']) }));
        log(`plan review: ${pr.pass ? 'pass' : `fail (${pr.findings.join('; ')})`}`);
      }
      const stop = await stalled(ran.failed);
      if (stop) return stop;
      continue;
    }
    planRounds = 0;
    if (n.action === 'review') {
      const actor = `reviewer-${n.task}-${i}`;
      if (save((x) => W.dispatch(x, n.task, { by: actor, role: 'reviewer' })).parked) { log(`${n.task}: parked (interrupted too often)`); continue; }
      const ran = await launch('reviewer', prompts.reviewer(w, n.task), { WK_ACTOR: actor }, n.task);
      if (ran.error) { save((x) => { delete x.tasks.find((y) => y.id === n.task).run; }); return unstartable(ran.error); }
      const verdict = ['pass', 'fail'].includes(ran.result?.verdict) ? ran.result.verdict : null;
      save((x) => {
        const t = x.tasks.find((y) => y.id === n.task);
        delete t.run;
        if (t.state !== 'review' || (!verdict && ran.failed)) return;
        W.review(x, n.task, { by: actor, pass: verdict === 'pass', note: verdict ? String(ran.result.note || '').slice(0, 400) : 'the reviewer gave no verdict' });
      });
      const stop = await stalled(verdict ? '' : ran.failed);
      if (stop) return stop;
      continue;
    }
    // start or resume: record each builder, launch them (one, or several in worktrees), then run the checks here.
    // Worktrees start from the last commit, so work nobody committed would be missing from them: then build one at a time.
    const dirty = W.uncommitted(root, exec);
    const loose = parallel > 1 && dirty;
    if (loose) log('uncommitted work in the checkout: building one at a time');
    const jobs = [];
    for (const task of W.runnable(w, serial || loose ? 1 : parallel)) {
      const actor = `builder-${task}-${i}`;
      const was = w.tasks.find((t) => t.id === task);
      const d = save((x) => W.dispatch(x, task, { by: actor }));
      if (d.parked) { log(`${task}: parked (interrupted too often)`); continue; }
      // Is the work needed? On a first start, or after an interruption, run the check before spending an agent on it.
      if (!was.red || was.state === 'doing') {
        const now = W.loadWork(root, id);
        const pre = W.runTaskCheck(now, task, { cwd: root, exec });
        const served = pre.ok || pre.human || dirty ? null : W.servedAlready(now, task, { cwd: root, exec });
        const b = save((x) => W.before(x, task, pre, { cwd: root, dirty, served }));
        if (b.met) { log(`${task}: already met (its check passed before any work; no agent was run) -> ${b.state}`); continue; }
        if (b.unneeded) { log(`${task}: not needed (${served.join(', ')} already pass without it); back to the plan`); continue; }
      }
      jobs.push({ task, actor, cwd: root });
    }
    const apart = jobs.length > 1;
    w = W.loadWork(root, id);
    await Promise.all(jobs.map(async (j) => {
      if (apart) j.cwd = addWorktree(root, id, j.task, exec);
      if (!j.cwd) return;
      const at = stamp(j.cwd);
      if (!apart) j.before = looseFiles(root, exec); // after the task's own check has run: what it left is not the builder's
      const ran = await launch('builder', prompts.builder(w, j.task), { WK_ACTOR: j.actor }, j.task, j.cwd, jobs.length);
      j.error = ran.error;
      if (ran.failed && stamp(j.cwd) === at) j.idle = ran.failed;
    }));
    let dead = null;
    let idle = '';
    for (const j of jobs) { // one at a time: check, land, record
      if (j.error || j.idle || !j.cwd) { // the agent never started or failed before changing anything, or no worktree could be made (no commit yet, say): not the task's fault, so no attempt is counted
        if (j.error || j.idle) { if (j.error) dead = j.error; else idle = j.idle; if (apart) dropWorktree(root, id, j.task, exec); }
        else { serial = true; log(`${j.task}: could not create a git worktree; building one at a time from here`); } // build in the checkout from now on
        save((x) => { delete x.tasks.find((y) => y.id === j.task).run; });
        continue;
      }
      // In the checkout itself: commit what the builder left, and only that: what was loose before it started and is
      // as it was (the owner's own files, something a check wrote) stays loose. The check then runs on committed work.
      const mine = apart ? [] : [...looseFiles(root, exec)].filter(([path, now]) => j.before.get(path) !== now);
      const lost = !commitLoose(root, j.task, exec, mine.map(([path]) => literal(path)), mine.filter(([, now]) => /(^|;).[^ ]:/.test(now)).map(([path]) => literal(path)));
      let result = W.runTaskCheck(W.loadWork(root, id), j.task, { cwd: j.cwd, exec });
      // Work the loop could not commit is not verified work, here as in a worktree.
      if (lost) result = { ...result, ok: false, reason: 'its work could not be committed (git add or commit failed)', ev: { ...result.ev, ok: false } };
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
    const halt = await stalled(idle);
    if (halt) return halt;
  }
}
