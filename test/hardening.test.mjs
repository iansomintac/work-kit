// Hardening carried over from outcome-kit (the Yunagi Hours workflow-simplification branch): one driver at a time,
// no lost state updates, crashes counted, a clean environment for agents and checks, an optional separate worker
// user, parallel tasks within a limit, a watch-only mode, and cost taken from the agent's own report.
// Every agent here is the scripted fixture: no model call, no cost.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import * as W from '../lib/work.mjs';
import { drive, EXIT, workerUser, AGENT_PRESETS } from '../lib/driver.mjs';
import { tempRepo, wk, KIT, WK, sampleDefinition, parallelDefinition, git, BUILD } from './helpers.mjs';

const FIXTURE = `"${process.execPath}" "${join(KIT, 'test', 'fixtures', 'agent.mjs')}"`;
const sample = (dir = tempRepo()) => { wk(dir, ['new', 'greet', '--intent', 'x']); W.saveWork(dir, sampleDefinition(W.loadWork(dir, 'greet'))); return dir; };
const states = (dir) => W.loadWork(dir, 'greet').tasks.map((t) => `${t.id}:${t.state}`);

test('lock: exclusive, released, and a dead owner is taken over', () => {
  const dir = tempRepo();
  const release = W.lock(dir, 'greet.run');
  assert.equal(typeof release, 'function');
  assert.equal(W.lock(dir, 'greet.run'), null); // held by a live process (this one)
  release();
  const again = W.lock(dir, 'greet.run');
  assert.equal(typeof again, 'function');
  again();
  const stale = join(dir, '.work', '.local', 'greet.run.lock');
  mkdirSync(stale, { recursive: true });
  writeFileSync(join(stale, 'pid'), '999999'); // nobody has this pid
  const taken = W.lock(dir, 'greet.run');
  assert.equal(typeof taken, 'function');
  taken();
});

test('one driver per initiative: a second run is refused while the first holds the lock', async () => {
  const dir = sample();
  const release = W.lock(dir, 'greet.run');
  const r = wk(dir, ['run', '--agent', FIXTURE]);
  assert.equal(r.code, EXIT.busy, r.out + r.err);
  assert.match(r.out, /another driver/);
  assert.deepEqual(states(dir), ['T0:todo', 'T1:todo', 'T2:todo']);
  const inProcess = await drive({ root: dir, id: 'greet', runAgent: async () => assert.fail('must not dispatch') });
  assert.equal(inProcess.code, EXIT.busy);
  release();
  assert.equal(wk(dir, ['run', '--agent', FIXTURE]).code, 0);
});

test('no lost update: a command run while a slow check is running is kept', async () => {
  const dir = sample();
  const w = W.loadWork(dir, 'greet'); w.tasks[0].verify = { run: 'sleep 1 && test -d src' }; W.saveWork(dir, w);
  wk(dir, ['start', 'T0']); mkdirSync(join(dir, 'src'));
  const slow = spawn(process.execPath, [WK, 'verify', 'T0'], { cwd: dir, env: { ...process.env, WK_ROLE: '' }, stdio: 'ignore' });
  const done = new Promise((res) => slow.on('exit', res));
  await new Promise((res) => setTimeout(res, 400));
  assert.equal(wk(dir, ['decide', 'D9', '--question', 'tabs or spaces?', '--choice', 'spaces']).code, 0);
  assert.equal(await done, 0);
  const end = W.loadWork(dir, 'greet');
  assert.equal(end.tasks[0].state, 'verified');
  assert.equal(end.decisions.find((d) => d.id === 'D9')?.choice, 'spaces'); // not overwritten by the verify that started first
});

test('an interrupted dispatch counts: a builder that takes the run down twice is parked, not retried for ever', () => {
  const dir = sample();
  const run = () => wk(dir, ['run', '--agent', FIXTURE], { env: { FIXTURE_CRASH_ALWAYS: 'T1' } });
  assert.notEqual(run().code, 0); // killed mid-T1
  assert.match(W.loadWork(dir, 'greet').tasks[1].run?.by || '', /^builder-T1/); // written before the launch, so it survived the kill
  assert.notEqual(run().code, 0); // resumed, killed again
  const third = run();
  assert.equal(third.code, EXIT.stopped, third.out + third.err);
  assert.match(third.out, /interrupted/);
  const t1 = W.loadWork(dir, 'greet').tasks[1];
  assert.equal(t1.state, 'parked');
  assert.equal(t1.interrupted, 2);
});

test('agents and checks get an allowlisted environment: no GitHub or token variables, nothing unlisted', () => {
  const dir = sample();
  const spy = join(mkdtempSync(join(tmpdir(), 'wk-spy-')), 'env.json');
  const w = W.loadWork(dir, 'greet');
  w.tasks[0].verify = { run: 'test -z "$GH_TOKEN" && test -z "$UNLISTED" && test "$LISTED" = yes && test -d src' };
  W.saveWork(dir, w);
  const r = wk(dir, ['run', '--agent', FIXTURE, '--env-pass', 'LISTED,FIXTURE_*'], { env: { WK_ENV_PASS: '', FIXTURE_SPY: spy, GH_TOKEN: 'gh-secret', GITHUB_TOKEN: 'gh2', SOME_API_TOKEN: 's3', GIT_AUTHOR_NAME: 'x', FIXTURE_TOKEN: 'ft', UNLISTED: 'u', LISTED: 'yes' } });
  assert.equal(r.code, 0, r.out + r.err);
  const seen = JSON.parse(readFileSync(spy, 'utf8'));
  for (const k of ['GH_TOKEN', 'GITHUB_TOKEN', 'SOME_API_TOKEN', 'GIT_AUTHOR_NAME', 'FIXTURE_TOKEN', 'UNLISTED']) assert.equal(k in seen, false, k);
  for (const k of ['PATH', 'LISTED', 'WK_TASK', 'WK_ROLE', 'FIXTURE_SPY']) assert.equal(k in seen, true, k);
  assert.equal(W.loadWork(dir, 'greet').tasks[0].state, 'verified'); // the check saw the same clean environment
});

test('a token passes only when named exactly', () => {
  const env = W.workerEnv(['MY_*', 'MY_OAUTH_TOKEN'], { PATH: '/bin', MY_NAME: 'a', MY_API_TOKEN: 'b', MY_OAUTH_TOKEN: 'c', GITHUB_SHA: 'd', OTHER: 'e' });
  assert.deepEqual(env, { PATH: '/bin', MY_NAME: 'a', MY_OAUTH_TOKEN: 'c' });
});

test('parallel: independent tasks run at once within the limit, each in its own worktree, and their work is merged', () => {
  const run = (parallel) => {
    const dir = tempRepo();
    wk(dir, ['new', 'greet', '--intent', 'x']); W.saveWork(dir, parallelDefinition(W.loadWork(dir, 'greet')));
    git(dir, 'add', '-A'); git(dir, 'commit', '-q', '-m', 'plan');
    const trace = join(mkdtempSync(join(tmpdir(), 'wk-trace-')), 'trace.log');
    const r = wk(dir, ['run', '--agent', FIXTURE, ...(parallel ? ['--parallel', String(parallel)] : [])], { env: { FIXTURE_TRACE: trace, FIXTURE_SLEEP_MS: '500' } });
    assert.equal(r.code, 0, r.out + r.err);
    let now = 0; let peak = 0;
    for (const line of readFileSync(trace, 'utf8').trim().split('\n')) { now += line.startsWith('start') ? 1 : -1; peak = Math.max(peak, now); }
    return { dir, peak };
  };
  assert.equal(run(0).peak, 1); // the default: one task at a time, in the checkout itself
  const two = run(2);
  assert.equal(two.peak, 2); // three independent tasks, never more than two builders
  assert.deepEqual(states(two.dir), ['TA:verified', 'TB:verified', 'TC:verified', 'TD:verified']);
  assert.equal(W.loadWork(two.dir, 'greet').status, 'done');
  for (const f of ['a.txt', 'b.txt', 'c.txt', 'd.txt']) assert.ok(existsSync(join(two.dir, f)), f);
  assert.equal(git(two.dir, 'worktree', 'list').split('\n').length, 1); // worktrees cleaned up
  assert.equal(git(two.dir, 'branch', '--list', 'wk/*'), '');
  assert.equal(wk(two.dir, ['check', '--rerun']).code, 0);
});

test('parallel: work that does not merge is a failed attempt, retried on top of what landed', () => {
  const dir = tempRepo();
  wk(dir, ['new', 'greet', '--intent', 'x']);
  const w = W.loadWork(dir, 'greet');
  w.asks = [{ id: 'A1', text: 'x and y', covered_by: ['R1', 'R2'] }];
  w.requirements = [
    { id: 'R1', must: true, text: 'shared.txt has x', accept: [{ id: 'R1.a', run: 'grep -q x shared.txt' }] },
    { id: 'R2', must: true, text: 'shared.txt has y', accept: [{ id: 'R2.a', run: 'grep -q y shared.txt' }] },
  ];
  w.tasks = [
    { id: 'TX', title: 'add x', traces: ['R1'], verify: { accept: 'R1.a' }, state: 'todo' },
    { id: 'TY', title: 'add y', traces: ['R2'], verify: { accept: 'R2.a' }, state: 'todo' },
  ];
  W.saveWork(dir, w); git(dir, 'add', '-A'); git(dir, 'commit', '-q', '-m', 'plan');
  const r = wk(dir, ['run', '--agent', FIXTURE, '--parallel', '2']);
  assert.equal(r.code, 0, r.out + r.err);
  const end = W.loadWork(dir, 'greet');
  assert.equal(end.status, 'done');
  assert.equal(end.tasks[1].attempts, 1);
  assert.match(end.log.find((e) => e.event === 'failed' && e.task === 'TY').note, /does not merge/);
  assert.match(readFileSync(join(dir, 'shared.txt'), 'utf8'), /x\ny\n/);
});

test('parallel: a builder that changes .work/ on its branch is refused at the merge', () => {
  const dir = tempRepo();
  wk(dir, ['new', 'greet', '--intent', 'x']); W.saveWork(dir, parallelDefinition(W.loadWork(dir, 'greet')));
  git(dir, 'add', '-A'); git(dir, 'commit', '-q', '-m', 'plan');
  const r = wk(dir, ['run', '--agent', FIXTURE, '--parallel', '3'], { env: { FIXTURE_FORGE: 'TB' } });
  assert.equal(r.code, 0, r.out + r.err); // refused once, then built honestly
  const end = W.loadWork(dir, 'greet');
  assert.equal(end.tasks[1].attempts, 1);
  assert.match(end.log.find((e) => e.event === 'failed' && e.task === 'TB').note, /\.work/);
  assert.equal(end.tasks[3].evidence.filter((e) => e.ok).length, 1); // TD was verified by its check, not by the forged file
});

test('parallel: uncommitted work in the checkout means one at a time, so no worktree misses it', () => {
  const dir = tempRepo();
  wk(dir, ['new', 'greet', '--intent', 'x']); W.saveWork(dir, parallelDefinition(W.loadWork(dir, 'greet')));
  git(dir, 'add', '-A'); git(dir, 'commit', '-q', '-m', 'plan');
  writeFileSync(join(dir, 'notes.txt'), 'not committed\n');
  const trace = join(mkdtempSync(join(tmpdir(), 'wk-trace-')), 'trace.log');
  const r = wk(dir, ['run', '--agent', FIXTURE, '--parallel', '3'], { env: { FIXTURE_TRACE: trace, FIXTURE_SLEEP_MS: '200', FIXTURE_NO_COMMIT: '1' } });
  assert.equal(r.code, 0, r.out + r.err);
  assert.match(r.out, /uncommitted work in the checkout: building one at a time/);
  let now = 0; let peak = 0;
  for (const line of readFileSync(trace, 'utf8').trim().split('\n')) { now += line.startsWith('start') ? 1 : -1; peak = Math.max(peak, now); }
  assert.equal(peak, 1);
  assert.equal(W.loadWork(dir, 'greet').status, 'done');
});

test('protected files: a task that changes one fails even when its check passes', () => {
  const dir = sample();
  const w = W.loadWork(dir, 'greet'); w.scope = { allow: [], protect: ['README.md', 'checks/**'] }; W.saveWork(dir, w);
  const r = wk(dir, ['run', '--agent', FIXTURE]);
  assert.equal(r.code, EXIT.stopped, r.out + r.err); // T2 rewrites README.md twice and is parked
  const t2 = W.loadWork(dir, 'greet').tasks[2];
  assert.equal(t2.state, 'parked');
  assert.match(t2.last_failure, /protected: README\.md/);
  const end = W.loadWork(dir, 'greet');
  assert.equal(end.status, 'active'); // the README now satisfies R2's check, but that outcome came through a protected file
  assert.deepEqual(end.reconciliations.at(-1).failing, ['scope']);
  assert.deepEqual(W.outOfScope(['checks/a.sh', 'src/x.js', '.work/greet.json'], [], ['checks/**']), ['checks/a.sh']);
});

const fourTasks = (commit = true) => {
  const dir = tempRepo();
  wk(dir, ['new', 'greet', '--intent', 'x']); W.saveWork(dir, parallelDefinition(W.loadWork(dir, 'greet')));
  if (commit) { git(dir, 'add', '-A'); git(dir, 'commit', '-q', '-m', 'plan'); }
  return dir;
};

test('parallel: work the loop cannot commit is a failed attempt, never a verified task whose change is gone', () => {
  const dir = fourTasks();
  for (const [k, v] of [['commit.gpgsign', 'true'], ['gpg.format', 'ssh'], ['gpg.ssh.program', '/bin/false'], ['user.signingkey', '/nonexistent']]) git(dir, 'config', k, v);
  const r = wk(dir, ['run', '--agent', FIXTURE, '--parallel', '3'], { env: { FIXTURE_NO_COMMIT: '1' } });
  assert.equal(r.code, EXIT.stopped, r.out + r.err);
  const end = W.loadWork(dir, 'greet');
  assert.deepEqual(end.tasks.slice(0, 3).map((t) => t.state), ['parked', 'parked', 'parked']);
  assert.match(end.tasks[0].last_failure, /could not be committed/);
});

test('parallel: a repository with no commit yet is built one at a time instead of failing every task', () => {
  const dir = mkdtempSync(join(tmpdir(), 'wk-empty-'));
  git(dir, 'init', '-q', '-b', 'work'); git(dir, 'config', 'user.email', 't@example.com'); git(dir, 'config', 'user.name', 't');
  wk(dir, ['new', 'greet', '--intent', 'x']); W.saveWork(dir, parallelDefinition(W.loadWork(dir, 'greet')));
  const r = wk(dir, ['run', '--agent', FIXTURE, '--parallel', '3']);
  assert.equal(r.code, 0, r.out + r.err);
  assert.match(r.out, /building one at a time/);
  assert.equal(W.loadWork(dir, 'greet').tasks.every((t) => !t.attempts), true);
});

test('parallel: a branch of yours that happens to carry the loop\'s name is kept as a backup, not deleted', () => {
  const dir = fourTasks();
  git(dir, 'checkout', '-q', '-b', 'wk/greet/TA'); writeFileSync(join(dir, 'mine.txt'), 'mine\n'); git(dir, 'add', '-A'); git(dir, 'commit', '-q', '-m', 'my own work');
  const mine = git(dir, 'rev-parse', 'HEAD');
  git(dir, 'checkout', '-q', 'work');
  assert.equal(wk(dir, ['run', '--agent', FIXTURE, '--parallel', '3']).code, 0);
  const backups = git(dir, 'branch', '--list', 'backup/*', '--format', '%(objectname)');
  assert.equal(backups, mine);
});

test('scope sees renames and odd file names: a protected file moved away, or one with a non-ASCII name, is still caught', () => {
  const dir = tempRepo();
  writeFileSync(join(dir, 'check.sh'), 'exit 0\n'); writeFileSync(join(dir, 'café.sh'), 'exit 0\n');
  git(dir, 'add', '-A'); git(dir, 'commit', '-q', '-m', 'checks');
  const base = git(dir, 'rev-parse', 'HEAD');
  git(dir, 'mv', 'check.sh', 'moved.sh'); writeFileSync(join(dir, 'café.sh'), 'exit 1\n');
  git(dir, 'add', '-A'); git(dir, 'commit', '-q', '-m', 'sneaky');
  assert.deepEqual(W.outOfScope(W.changedFiles(dir, base), [], ['check.sh', 'café.sh']).sort(), ['café.sh', 'check.sh']);
});

test('an agent that outlives its time limit ends the step, even when it left a child holding the output open', () => {
  const dir = sample();
  const t0 = Date.now();
  const r = wk(dir, ['run', '--agent', 'sleep 30 & wait'], { env: { WK_AGENT_TIMEOUT_MS: '700' } });
  assert.equal(r.code, EXIT.stopped, r.out + r.err); // T0 never built: two attempts, parked
  assert.ok(Date.now() - t0 < 15000, `took ${Date.now() - t0} ms`);
});

test('a reviewer that takes the run down is counted too: the task parks instead of being reviewed for ever', () => {
  const dir = sample();
  const w = W.loadWork(dir, 'greet'); w.tasks[0].review = true; W.saveWork(dir, w);
  const run = () => wk(dir, ['run', '--agent', FIXTURE], { env: { FIXTURE_CRASH_REVIEW: 'T0' } });
  assert.notEqual(run().code, 0);
  assert.notEqual(run().code, 0);
  const third = run();
  assert.equal(third.code, EXIT.stopped, third.out + third.err);
  const t0 = W.loadWork(dir, 'greet').tasks[0];
  assert.equal(t0.state, 'parked');
  assert.match(t0.last_failure, /interrupted 2 times/);
});

test('a planner that takes the run down is counted as well: the run stops and says so', () => {
  const dir = tempRepo();
  wk(dir, ['new', 'greet', '--intent', 'x']);
  const run = () => wk(dir, ['run', '--agent', FIXTURE], { env: { FIXTURE_CRASH_PLAN: '1' } });
  assert.notEqual(run().code, 0);
  assert.notEqual(run().code, 0);
  const third = run();
  assert.equal(third.code, EXIT.stopped, third.out + third.err);
  assert.match(third.out, /planning was interrupted too often/);
});

test('secret-looking names pass only when named exactly; each preset names its own key', () => {
  const env = W.workerEnv(['A_*'], { A_NAME: '1', A_PASSWORD: '2', A_SECRET: '3', A_API_KEY: '4', A_token: '5', A_TOKEN_FILE: '6', A_CREDENTIALS: '7' });
  assert.deepEqual(env, { A_NAME: '1' });
  const claude = W.workerEnv(AGENT_PRESETS.claude.pass, { ANTHROPIC_API_KEY: 'k', ANTHROPIC_BASE_URL: 'u', CLAUDE_CODE_OAUTH_TOKEN: 't', CLAUDE_OTHER_SECRET: 's', OPENAI_API_KEY: 'o' });
  assert.deepEqual(Object.keys(claude).sort(), ['ANTHROPIC_API_KEY', 'ANTHROPIC_BASE_URL', 'CLAUDE_CODE_OAUTH_TOKEN']);
  assert.deepEqual(Object.keys(W.workerEnv(AGENT_PRESETS.codex.pass, { OPENAI_API_KEY: 'o', ANTHROPIC_API_KEY: 'k' })), ['OPENAI_API_KEY']);
});

test('shadow mode: reports what would run and what is unmet, and changes nothing', () => {
  const dir = sample();
  const before = readFileSync(W.workPath(dir, 'greet'), 'utf8');
  const gitBefore = [git(dir, 'status', '--porcelain'), git(dir, 'rev-parse', 'HEAD'), git(dir, 'worktree', 'list'), git(dir, 'branch', '--list')].join('|');
  const r = wk(dir, ['run', '--shadow', '--agent', FIXTURE]);
  assert.equal(r.code, 0, r.out + r.err);
  assert.match(r.out, /would dispatch builder T0/);
  assert.match(r.out, /unmet: R1\.a, R2\.a/);
  assert.equal(readFileSync(W.workPath(dir, 'greet'), 'utf8'), before);
  assert.equal(existsSync(join(dir, '.work', '.local', 'logs')), false);
  assert.equal(existsSync(join(dir, '.work', '.local', 'greet.run.lock')), false);
  assert.equal(existsSync(join(dir, 'src')), false);
  assert.equal([git(dir, 'status', '--porcelain'), git(dir, 'rev-parse', 'HEAD'), git(dir, 'worktree', 'list'), git(dir, 'branch', '--list')].join('|'), gitBefore);
});

test('cost: the agent\'s own cost report is recorded, and the budget stops the run', () => {
  const dir = sample();
  const w = W.loadWork(dir, 'greet'); w.budget.max_cost_usd = 0.5; W.saveWork(dir, w);
  const r = wk(dir, ['run', '--agent', FIXTURE], { env: { FIXTURE_COST: '0.25' } });
  assert.equal(r.code, EXIT.stopped, r.out + r.err);
  assert.match(r.out, /budget: spent \$0\.50 of \$0\.5/);
  const end = W.loadWork(dir, 'greet');
  assert.equal(W.spent(end), 0.5);
  assert.deepEqual(end.costs.map((c) => c.task), ['T0', 'T1']);
  assert.deepEqual(states(dir), ['T0:verified', 'T1:verified', 'T2:todo']);
});

test('live harness: refuses a real agent without WK_LIVE=1; its plumbing passes with the fixture agent', () => {
  const evid = mkdtempSync(join(tmpdir(), 'wk-live-'));
  const live = (args, env = {}) => spawnSync(process.execPath, [join(KIT, 'test', 'live.mjs'), evid, ...args], { encoding: 'utf8', env: { ...process.env, WK_ROLE: '', WK_LIVE: '', WK_ENV_PASS: 'FIXTURE_*', NODE_NO_WARNINGS: '1', ...env } });
  const refused = live(['--agent', 'claude']);
  assert.equal(refused.status, 2);
  assert.match(refused.stderr, /WK_LIVE=1/);
  const ok = live(['--agent', FIXTURE], { FIXTURE_COST: '0.01' });
  assert.equal(ok.status, 0, ok.stdout + ok.stderr);
  const res = JSON.parse(readFileSync(join(evid, 'live-results.json'), 'utf8'));
  assert.equal(res.pass, true);
  assert.equal(res.cost_usd, 0.03);
  assert.equal(res.budget_usd, 1); // the default spend cap is written into the initiative the agent runs
  assert.deepEqual(res.tasks, ['T0:verified', 'T1:verified', 'T2:verified']);
});

test('an agent that cannot be started stops the run and costs the tasks nothing', () => {
  const dir = sample();
  const r = wk(dir, ['run', '--agent', '/nonexistent/agent --flag']);
  assert.equal(r.code, EXIT.stopped, r.out + r.err);
  assert.match(r.out, /the agent could not be started/);
  const t0 = W.loadWork(dir, 'greet').tasks[0];
  assert.equal(t0.attempts ?? 0, 0);
  assert.equal(t0.run, undefined);
  assert.notEqual(t0.state, 'parked');
});

test('wk help names every option wk run reads', () => {
  const help = wk(tempRepo(), ['help']).out;
  const src = readFileSync(WK, 'utf8');
  const read = [...src.slice(src.indexOf('async function run(')).matchAll(/opt(?:\.(\w+)|\['([\w-]+)'\])/g)].map((m) => m[1] || m[2]);
  assert.ok(read.length >= 5, read.join(','));
  for (const o of new Set(read)) if (o !== 'worker-gid') assert.ok(help.includes(`--${o}`), `--${o} is read by wk run but not in wk help`);
});

const root = typeof process.getuid === 'function' && process.getuid() === 0;
test('separate worker user: the builder cannot touch state, read the driver\'s files or stop the driver; the work still completes', { skip: !root && 'needs root to switch user' }, () => {
  const dir = sample();
  const w = W.loadWork(dir, 'greet'); w.tasks[0].verify = { run: 'test "$(id -u)" = 65534 && test -d src' }; W.saveWork(dir, w); // checks run as the worker too
  chmodSync(dir, 0o755);
  const priv = mkdtempSync(join(tmpdir(), 'wk-private-')); // 0700, owned by the driver's user
  writeFileSync(join(priv, 'secret'), 'driver-only');
  const shared = mkdtempSync(join(tmpdir(), 'wk-shared-')); chmodSync(shared, 0o777);
  const report = join(shared, 'escape.json');
  // The worker must be able to read the agent it is asked to run: this checkout may sit where it cannot go (a CI
  // runner's home), so the scripted agent and what it imports are copied somewhere any user can read.
  const pub = mkdtempSync(join(tmpdir(), 'wk-agent-')); chmodSync(pub, 0o755);
  for (const d of ['lib', 'bin', 'test']) cpSync(join(KIT, d), join(pub, d), { recursive: true });
  const FIXTURE = `"${process.execPath}" "${join(pub, 'test', 'fixtures', 'agent.mjs')}"`;
  const r = wk(dir, ['run', '--agent', FIXTURE, '--worker-uid', '65534'], { env: { FIXTURE_ESCAPE: 'T1', FIXTURE_REPORT: report, FIXTURE_SECRET: join(priv, 'secret'), FIXTURE_DIR: shared } });
  assert.equal(r.code, 0, r.out + r.err);
  const tried = JSON.parse(readFileSync(report, 'utf8'));
  assert.equal(tried.uid, 65534);
  assert.match(tried.read_secret, /^refused/);
  assert.match(tried.write_state, /^refused/);
  assert.match(tried.replace_state_dir, /^refused/);
  assert.match(tried.kill_driver, /^refused/);
  assert.deepEqual(states(dir), ['T0:verified', 'T1:verified', 'T2:verified']);
  assert.equal(W.loadWork(dir, 'greet').status, 'done');
  // Planning, review and decisions write state, which the worker may not: the loop says so instead of failing oddly.
  const fresh = tempRepo(); chmodSync(fresh, 0o755);
  wk(fresh, ['new', 'greet', '--intent', 'x']);
  const p = wk(fresh, ['run', '--agent', FIXTURE, '--worker-uid', '65534'], { env: { FIXTURE_DIR: shared } });
  assert.equal(p.code, EXIT.stopped, p.out + p.err);
  assert.match(p.out, /separate-user mode builds only/);
});

test('separate worker user: refused unless the driver is root, never silently run unprotected', () => {
  assert.equal(workerUser(undefined, undefined, 1000), null);
  assert.throws(() => workerUser('65534', undefined, 1000), /root/);
  assert.throws(() => workerUser('0', undefined, 0), /other than root/);
  assert.deepEqual(workerUser('65534', undefined, 0), { uid: 65534, gid: 65534 });
});

// ---- found by reconciling against the owner's second brief (docs/reconciliation.md) -------------------------------

const builders = (dir) => readdirSync(join(dir, '.work', '.local', 'logs')).filter((f) => f.startsWith('builder-'));

test('work that is already done costs no agent: a task whose check passes before any work is recorded as already met', () => {
  const dir = sample();
  BUILD.T0(dir); BUILD.T1(dir); // somebody already made the folder and the function
  git(dir, 'add', '-A'); git(dir, 'commit', '-q', '-m', 'plan and earlier work');
  const r = wk(dir, ['run', '--agent', FIXTURE]);
  assert.equal(r.code, EXIT.done, r.out + r.err);
  assert.match(r.out, /T0: already met/);
  assert.match(r.out, /T1: already met/);
  const w = W.loadWork(dir, 'greet');
  assert.match(w.tasks[1].evidence.at(-1).note, /already met/);
  assert.ok(builders(dir).every((f) => f.includes('T2')), builders(dir).join()); // one agent, for the one task that needed work
  assert.equal(builders(dir).length, 1);
});

test('a fix is seen failing before it is seen passing: the record holds both, in a run and in a session', () => {
  const dir = sample();
  git(dir, 'add', '-A'); git(dir, 'commit', '-q', '-m', 'plan');
  assert.equal(wk(dir, ['run', '--agent', FIXTURE]).code, EXIT.done);
  const t1 = W.loadWork(dir, 'greet').tasks[1];
  assert.equal(t1.red.ok, false);
  assert.notEqual(t1.red.exit, 0);
  assert.equal(t1.evidence.at(-1).ok, true);
  assert.notEqual(t1.red.commit, t1.evidence.at(-1).commit); // failing at one commit, passing at a later one
  // the same in a session: wk start runs the check first
  const s = sample();
  assert.match(wk(s, ['start', 'T0']).out, /T0: doing \(its check fails now/);
  assert.equal(W.loadWork(s, 'greet').tasks[0].red.ok, false);
  BUILD.T0(s);
  assert.equal(wk(s, ['verify', 'T0']).code, 0);
  BUILD.T1(s); // done before anyone started it, but not committed: that is not yet "already met"
  assert.match(wk(s, ['start', 'T1']).out, /T1: doing \(its check passes already, with uncommitted changes/);
  assert.equal(W.loadWork(s, 'greet').tasks[1].state, 'doing');
  const c = sample();
  BUILD.T0(c); git(c, 'add', '-A'); git(c, 'commit', '-q', '-m', 'the folder, committed');
  assert.match(wk(c, ['start', 'T0']).out, /T0: already met/);
  assert.equal(W.loadWork(c, 'greet').tasks[0].state, 'verified');
});

test('already met is only said of committed work: uncommitted work goes to a builder, who commits it', () => {
  const dir = sample();
  git(dir, 'add', '-A'); git(dir, 'commit', '-q', '-m', 'plan');
  BUILD.T0(dir); BUILD.T1(dir); BUILD.T2(dir); // every check would pass, and none of it is committed
  const r = wk(dir, ['run', '--agent', FIXTURE]);
  assert.equal(r.code, EXIT.done, r.out + r.err);
  assert.doesNotMatch(r.out, /T0: already met/);
  assert.ok(builders(dir).some((f) => f.includes('T0')), 'a builder took the first task and committed what was lying there');
  assert.equal(spawnSync('git', ['status', '--porcelain'], { cwd: dir, encoding: 'utf8' }).stdout.trim(), ''); // the branch holds the work the state describes
});

test('an agent that fails without changing anything is not the task\'s failure: the run waits, tries again, then stops and parks nothing', () => {
  const dir = sample();
  git(dir, 'add', '-A'); git(dir, 'commit', '-q', '-m', 'plan');
  const r = wk(dir, ['run', '--agent', FIXTURE], { env: { FIXTURE_FAIL: 'always', WK_RETRY_WAIT_MS: '1' } });
  assert.equal(r.code, EXIT.stopped, r.out + r.err);
  assert.match(r.out, /the agent failed 3 times in a row without changing anything/);
  assert.match(r.out, /usage limit reached/);
  for (const t of W.loadWork(dir, 'greet').tasks) {
    assert.notEqual(t.state, 'parked');
    assert.equal(t.attempts ?? 0, 0);
    assert.equal(t.run, undefined);
  }
  // a limit that lifts: two failures, then the work goes through, still with nothing charged
  const again = sample();
  git(again, 'add', '-A'); git(again, 'commit', '-q', '-m', 'plan');
  const r2 = wk(again, ['run', '--agent', FIXTURE], { env: { FIXTURE_FAIL: '2', WK_RETRY_WAIT_MS: '1' } });
  assert.equal(r2.code, EXIT.done, r2.out + r2.err);
  assert.ok(W.loadWork(again, 'greet').tasks.every((t) => (t.attempts ?? 0) === 0));
  // an agent killed outright (out of memory, say) is the same case
  const killed = sample();
  git(killed, 'add', '-A'); git(killed, 'commit', '-q', '-m', 'plan');
  const r3 = wk(killed, ['run', '--agent', 'kill -9 $$'], { env: { WK_RETRY_WAIT_MS: '1' } });
  assert.match(r3.out, /the agent failed 3 times in a row without changing anything/);
  assert.notEqual(W.loadWork(killed, 'greet').tasks[0].state, 'parked');
  // but an agent that failed after changing something, even a file that was already changed, did attempt the task
  const dirty = sample();
  git(dirty, 'add', '-A'); git(dirty, 'commit', '-q', '-m', 'plan');
  writeFileSync(join(dirty, 'README.md'), '# sample\n\nnotes of yours\n');
  const r4 = wk(dirty, ['run', '--agent', 'echo more >> README.md; exit 1'], { env: { WK_RETRY_WAIT_MS: '1' } });
  assert.doesNotMatch(r4.out, /without changing anything/);
  assert.equal(W.loadWork(dirty, 'greet').tasks[0].attempts, 2);
});

test('wk run commits its state as it goes, so a fresh clone continues; --push sends the branch, never the default branch', () => {
  const sh = (cwd, ...args) => spawnSync('git', args, { cwd, encoding: 'utf8' });
  const remote = mkdtempSync(join(tmpdir(), 'wk-remote-'));
  sh(remote, 'init', '-q', '--bare', '-b', 'trunk');
  const dir = sample();
  git(dir, 'remote', 'add', 'origin', remote); git(dir, 'push', '-q', 'origin', 'work:trunk'); // the default branch
  git(dir, 'add', '-A'); git(dir, 'commit', '-q', '-m', 'plan');
  git(dir, 'push', '-q', '-u', 'origin', 'work');
  // the machine dies while T1 is being built
  wk(dir, ['run', '--agent', FIXTURE, '--push'], { env: { FIXTURE_CRASH: 'T1' } });
  // another machine: a fresh clone already knows T0 is verified, and finishes the job
  const clone = mkdtempSync(join(tmpdir(), 'wk-clone-'));
  sh(clone, 'clone', '-q', '-b', 'work', remote, '.');
  for (const [k, v] of [['user.email', 'test@example.com'], ['user.name', 'test'], ['commit.gpgsign', 'false']]) sh(clone, 'config', k, v);
  assert.equal(W.loadWork(clone, 'greet').tasks[0].state, 'verified');
  const r = wk(clone, ['run', '--agent', FIXTURE, '--push']);
  assert.equal(r.code, EXIT.done, r.out + r.err);
  assert.equal(sh(clone, 'status', '--porcelain').stdout.trim(), ''); // nothing left uncommitted
  assert.equal(JSON.parse(sh(remote, 'show', 'work:.work/greet.json').stdout).status, 'done');
  assert.equal(wk(clone, ['check', '--rerun']).code, 0);
  // on the default branch, whatever it is called (the remote says which), the state is committed here, never pushed
  const main = sample();
  git(main, 'branch', '-m', 'trunk'); git(main, 'add', '-A'); git(main, 'commit', '-q', '-m', 'plan');
  const remote2 = mkdtempSync(join(tmpdir(), 'wk-remote-'));
  sh(remote2, 'init', '-q', '--bare', '-b', 'trunk');
  git(main, 'remote', 'add', 'origin', remote2); git(main, 'push', '-q', '-u', 'origin', 'trunk');
  const before = sh(remote2, 'rev-parse', 'trunk').stdout;
  const r3 = wk(main, ['run', '--agent', FIXTURE, '--push']);
  assert.equal(r3.code, EXIT.done, r3.out + r3.err);
  assert.match(r3.out, /not pushing: trunk is the default branch/);
  assert.equal(sh(remote2, 'rev-parse', 'trunk').stdout, before);
  // and when the remote cannot say which branch is the default, nothing is pushed either
  const unknown = sample();
  git(unknown, 'add', '-A'); git(unknown, 'commit', '-q', '-m', 'plan');
  git(unknown, 'remote', 'add', 'origin', join(tmpdir(), 'wk-no-such-remote'));
  assert.match(wk(unknown, ['run', '--agent', FIXTURE, '--push']).out, /not pushing: could not ask origin which branch is the default/);
});

test('Ctrl-C on wk run still commits what the run had recorded', async () => {
  const dir = sample();
  git(dir, 'add', '-A'); git(dir, 'commit', '-q', '-m', 'plan');
  const run = spawn(process.execPath, [WK, 'run', '--agent', FIXTURE], { cwd: dir, env: { ...process.env, WK_ROLE: '', WK_ENV_PASS: 'FIXTURE_*', FIXTURE_SLEEP_MS: '5000' }, stdio: 'ignore' });
  const done = new Promise((res) => run.on('exit', res));
  await new Promise((res) => setTimeout(res, 1500)); // the builder for T0 is dispatched and asleep
  run.kill('SIGINT');
  assert.equal(await done, 130);
  assert.equal(spawnSync('git', ['status', '--porcelain', '--', '.work/greet.json'], { cwd: dir, encoding: 'utf8' }).stdout.trim(), '');
  assert.ok(JSON.parse(spawnSync('git', ['show', 'HEAD:.work/greet.json'], { cwd: dir, encoding: 'utf8' }).stdout).tasks[0].run, 'the dispatch in flight is in the committed state');
});

test('a separate worker user with --push: refused, so the driver never runs git hooks or settings the worker can write', { skip: !(typeof process.getuid === 'function' && process.getuid() === 0) && 'needs root to switch user' }, () => {
  const pub = mkdtempSync(join(tmpdir(), 'wk-pub-'));
  for (const d of ['lib', 'bin', 'test']) cpSync(join(KIT, d), join(pub, d), { recursive: true });
  chmodSync(pub, 0o755);
  const agent = `"${process.execPath}" "${join(pub, 'test', 'fixtures', 'agent.mjs')}"`;
  const dir = sample();
  git(dir, 'add', '-A'); git(dir, 'commit', '-q', '-m', 'plan');
  chmodSync(dir, 0o755);
  const remote = mkdtempSync(join(tmpdir(), 'wk-remote-'));
  spawnSync('git', ['init', '-q', '--bare', '-b', 'trunk'], { cwd: remote });
  git(dir, 'remote', 'add', 'origin', remote); git(dir, 'push', '-q', 'origin', 'work:trunk'); git(dir, 'push', '-q', '-u', 'origin', 'work');
  const proof = join(tmpdir(), `wk-hook-ran-${process.pid}`);
  writeFileSync(join(dir, '.git', 'hooks', 'pre-push'), `#!/bin/sh\nid -u > ${proof}\n`, { mode: 0o755 });
  const r = wk(dir, ['run', '--agent', agent, '--worker-uid', '65534', '--push'], { env: { FIXTURE_DIR: '/tmp' } });
  assert.match(r.out, /not pushing: with a separate worker user/);
  assert.equal(existsSync(proof), false, 'a hook the worker could write ran as the driver');
});
