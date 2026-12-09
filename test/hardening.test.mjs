// Hardening carried over from outcome-kit (the Yunagi Hours workflow-simplification branch): one driver at a time,
// no lost state updates, crashes counted, a clean environment for agents and checks, an optional separate worker
// user, parallel tasks within a limit, a watch-only mode, and cost taken from the agent's own report.
// Every agent here is the scripted fixture: no model call, no cost.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import * as W from '../lib/work.mjs';
import { drive, EXIT, workerUser, AGENT_PRESETS, agentArgv, prompts } from '../lib/driver.mjs';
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

test('live pilot: no real agent without WK_LIVE=1 and the owner\'s ceiling; every grader is proven without a model', async () => {
  const evid = mkdtempSync(join(tmpdir(), 'wk-live-'));
  const live = (args, env = {}) => spawnSync(process.execPath, [join(KIT, 'test', 'live.mjs'), evid, ...args], { encoding: 'utf8', env: { ...process.env, WK_ROLE: '', WK_LIVE: '', NODE_NO_WARNINGS: '1', ...env } });
  for (const [args, env] of [[['--tool', 'claude', '--ceiling', '5'], {}], [['--tool', 'codex'], { WK_LIVE: '1' }]]) {
    const refused = live(args, env);
    assert.equal(refused.status, 2, 'a real tool needs both WK_LIVE=1 and --ceiling');
    assert.match(refused.stderr, /WK_LIVE=1 and --ceiling/);
  }
  // Dry mode: each grader fails untouched and spoiled work and passes a right answer; the managed arm, and the kill
  // and restart, run on the scripted agent.
  const ok = live(['--tool', 'dry']);
  assert.equal(ok.status, 0, ok.stdout + ok.stderr);
  const res = JSON.parse(readFileSync(join(evid, 'results.json'), 'utf8'));
  assert.equal(res.total_usd, 0);
  const row = (id, arm) => res.rows.find((r) => r.case === id && r.arm === arm);
  for (const id of ['L1', 'L2', 'L3', 'L4', 'L5']) for (const state of ['untouched', 'solved', 'spoiled']) assert.equal(row(id, state).pass, true, `${id} grader on ${state} work`);
  assert.equal(row('L1', 'untouched').got, true, 'doing nothing is the right answer to a brainstorm');
  assert.equal(row('L3', 'spoiled').got, false, 'a fix with no test that catches the bug does not pass');
  assert.equal(row('L6', 'C (scripted agent)').pass, true, 'killed halfway, started again, finished, nothing built twice');
  assert.deepEqual(row('L6', 'C (scripted agent)').tasks, ['T0:verified', 'T1:verified', 'T2:verified']);
  // L7, the complex case: the planted plan is refused and corrected, the planted flaw refused and repaired.
  assert.equal(row('L7', 'untouched').pass, true);
  assert.equal(row('L7', 'C (scripted agent)').pass, true, row('L7', 'C (scripted agent)').why);
  assert.deepEqual(row('L7', 'C (scripted agent)').reviews, [false, true]);
  assert.deepEqual(row('L7', 'C (scripted agent)').tasks, ['T0:verified', 'T1:verified', 'T2:verified'], 'the task nobody needs is gone');
  // What a launch is, and what it cost, as the two tools report it.
  const { command, usage, charged } = await import('./live.mjs');
  assert.equal(charged({ usd: 0.12 }, 0.5), 0.12);
  assert.equal(charged({ usd: 0, timed_out: true }, 0.5), 0.5, 'a launch that reported nothing counts as its whole limit');
  assert.equal(charged({ usd: 0.12, timed_out: true }, 0.5), 0.5);
  assert.equal(live(['--tool', 'claude', '--ceiling', 'Infinity'], { WK_LIVE: '1' }).status, 2, 'a ceiling is a number of dollars');
  // On a plan sign-in nothing is charged, so the owner's limit is a number of launches, and it is just as required.
  const noLimit = live(['--tool', 'claude', '--auth', 'plan'], { WK_LIVE: '1' });
  assert.equal(noLimit.status, 2);
  assert.match(noLimit.stderr, /--launches/);
  assert.equal(live(['--tool', 'claude', '--auth', 'plan', '--launches', '4']).status, 2, 'and WK_LIVE=1 still');
  const { fits, launched } = await import('./live.mjs');
  assert.equal(fits({ auth: 'plan', launches: 4 }, { launches: 3 }, 1), true);
  assert.equal(fits({ auth: 'plan', launches: 4 }, { launches: 4 }, 1), false, 'the fifth launch does not start');
  // A managed run's launches are counted from its own log, across restarts: planners and reviewers too, not only builders.
  assert.equal(launched('[1] fix-plan: 1 plan problem(s)\n[2] review-plan: unreviewed\n[3] start T0: ready\nverify T0: pass -> verified\n[pilot] driver killed\n[1] review T0: wants review\n[2] reconcile: every task verified\n[3] approve-requirements: x\n[4] ask-owner: D1\n[5] stop: parked\n[6] done: reconciled'), 4);
  assert.equal(fits({ auth: 'key', ceiling: 2 }, { usd: 1.5 }, 0.5), true);
  assert.equal(fits({ auth: 'key', ceiling: 2 }, { usd: 1.75 }, 0.5), false);
  assert.ok(command('claude', { cap: 0.5, arm: 'A', turns: 30 }).join(' ').includes('--max-turns 30'));
  assert.ok(command('claude', { model: 'sonnet', cap: 0.5, arm: 'A' }).join(' ').includes('--max-budget-usd 0.5'));
  assert.ok(!command('claude', { cap: 0.5, arm: 'A' }).includes('--plugin-dir'), 'the tool alone gets no work-kit');
  assert.ok(command('claude', { cap: 0.5, arm: 'B' }).includes('--plugin-dir'));
  assert.deepEqual(usage('claude', '{"type":"result","total_cost_usd":0.1234,"usage":{"input_tokens":10,"cache_read_input_tokens":90,"output_tokens":5}}'), { usd: 0.1234, input: 100, output: 5 });
  assert.deepEqual(usage('codex', '{"type":"turn.completed","usage":{"input_tokens":100000,"output_tokens":10000}}\n{"type":"turn.completed","usage":{"input_tokens":100000,"output_tokens":10000}}'), { usd: 0.6, input: 200000, cached: 0, output: 20000 });
  // Input the API served from its cache is priced apart (seen live: five sixths of a Codex launch's input was cached).
  assert.deepEqual(usage('codex', '{"type":"turn.completed","usage":{"input_tokens":100000,"cached_input_tokens":80000,"output_tokens":1000}}'), { usd: 0.058, input: 100000, cached: 80000, output: 1000 });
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
  // Names are labels, permissions are not: clearing WK_ROLE and borrowing the owner's or another reviewer's name gets nowhere.
  assert.match(tried.approve_as_owner, /^refused/);
  assert.match(tried.review_as_another, /^refused/);
  assert.match(tried.decide_as_owner, /^refused/);
  // Nor does committing a forged copy of the state: what the branch ends with is the driver's file.
  assert.equal(tried.forge_in_git, 'committed');
  assert.deepEqual(JSON.parse(spawnSync('git', ['-c', 'safe.directory=*', 'show', 'HEAD:.work/greet.json'], { cwd: dir, encoding: 'utf8' }).stdout), JSON.parse(readFileSync(W.workPath(dir, 'greet'), 'utf8')));
  assert.ok(W.loadWork(dir, 'greet').tasks[2].evidence.at(-1).check, 'the state is the one built from evidence, not the forged one');
});

test('under a separate worker user: a whole complex initiative, with a rejected plan, corrective planning, a decision, a failed review and its repair; the worker never writes state', { skip: !root && 'needs root to switch user' }, () => {
  const pub = mkdtempSync(join(tmpdir(), 'wk-agent-')); chmodSync(pub, 0o755);
  for (const d of ['lib', 'bin', 'test']) cpSync(join(KIT, d), join(pub, d), { recursive: true });
  const agent = `"${process.execPath}" "${join(pub, 'test', 'fixtures', 'agent.mjs')}"`;
  const shared = mkdtempSync(join(tmpdir(), 'wk-shared-')); chmodSync(shared, 0o777);
  const dir = tempRepo(); chmodSync(dir, 0o755);
  wk(dir, ['new', 'greet', '--intent', 'add a documented greet function', '--tier', 'complex', '--owner', 'ian']);
  const run = () => wk(dir, ['run', '--agent', agent, '--worker-uid', '65534'], { env: { FIXTURE_DIR: shared, FIXTURE_PLAN_EXTRA: '1', FIXTURE_REVIEW: 'T1', FIXTURE_REVIEW_FAIL: 'T1', FIXTURE_NEEDS: 'T2:D1' } });
  const first = run(); // the planner defines done; only the owner can approve it
  assert.equal(first.code, EXIT.owner, first.out + first.err);
  assert.equal(wk(dir, ['approve', 'requirements', '--by', 'ian']).code, 0); // by the driver's user, who can write .work/
  // Two open questions: one a task waits on that an agent may settle, one only the owner may (the agent answers both).
  assert.equal(wk(dir, ['decide', 'D1', '--question', 'tabs or spaces?', '--kind', 'reversible']).code, 0);
  assert.equal(wk(dir, ['decide', 'D2', '--question', 'buy a bigger machine?', '--kind', 'spend']).code, 0);
  const second = run();
  assert.equal(second.code, EXIT.done, second.out + second.err);
  assert.match(second.out, /plan review: fail \(T9 is not needed/); // the first plan carried a task nobody needs
  assert.match(second.out, /plan review: pass/); // the planner dropped it and the plan was read again
  const w = W.loadWork(dir, 'greet');
  assert.deepEqual(w.tasks.map((t) => `${t.id}:${t.state}`), ['T0:verified', 'T1:verified', 'T2:verified']);
  assert.deepEqual(w.tasks[1].reviews.map((r) => r.pass), [false, true]); // changes requested, rebuilt, passed
  assert.equal(w.tasks[1].attempts, 1);
  assert.equal(w.status, 'done');
  const d1 = w.decisions.find((d) => d.id === 'D1');
  assert.equal(d1.choice, 'the first option'); // handed over by the worker, recorded by the loop under the agent's name
  assert.notEqual(d1.by, 'ian');
  assert.equal(w.decisions.find((d) => d.id === 'D2').choice, null, 'a spend decision is not the agent\'s, whatever it wrote');
  assert.equal(statSync(W.workPath(dir, 'greet')).uid, 0); // the state file was never the worker's
  assert.equal(statSync(join(dir, 'src', 'greet.mjs')).uid, 65534); // the work was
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

test('a builder that may not commit (a headless Claude without allow rules, Codex in its sandbox): the loop commits its work', () => {
  const dir = sample();
  git(dir, 'add', '-A'); git(dir, 'commit', '-q', '-m', 'plan');
  const r = wk(dir, ['run', '--agent', FIXTURE], { env: { FIXTURE_NO_COMMIT: '1' } });
  assert.equal(r.code, EXIT.done, r.out + r.err);
  const sh = (...a) => spawnSync('git', a, { cwd: dir, encoding: 'utf8' }).stdout.trim();
  assert.equal(sh('status', '--porcelain'), '', 'the branch holds the work the state describes');
  assert.match(sh('log', '--format=%s'), /^T0: work the builder left uncommitted$/m);
  // Seen live (2026-12-07): a builder whose shell command was refused took the edit inside it for done. It is told
  // what it can count on: its file tools, and the driver for the commit.
  const told = prompts.builder(W.loadWork(dir, 'greet'), 'T0');
  assert.match(told, /file-editing tools/);
  assert.match(told, /refused command has done nothing/);
  assert.match(told, /the driver commits/);
  // Loose files that were there before the builder started are somebody else's: the builder's work is committed,
  // they are not.
  const out = (cwd, ...a) => spawnSync('git', a, { cwd, encoding: 'utf8' }).stdout;
  const mixed = sample();
  git(mixed, 'add', '-A'); git(mixed, 'commit', '-q', '-m', 'plan');
  writeFileSync(join(mixed, 'notes.txt'), 'the owner was in the middle of this\n');
  assert.equal(wk(mixed, ['run', '--agent', FIXTURE], { env: { FIXTURE_NO_COMMIT: '1' } }).code, EXIT.done);
  assert.equal(out(mixed, 'status', '--porcelain').trim(), '?? notes.txt', 'only the owner\'s file is still loose');
  assert.match(out(mixed, 'log', '--format=%s'), /^T1: work the builder left uncommitted$/m);
  assert.doesNotMatch(out(mixed, 'log', '--name-only', '--format='), /notes\.txt/);
  // Found in review. What a builder staged under .work/ is not committed with its work.
  const staged = sample();
  git(staged, 'add', '-A'); git(staged, 'commit', '-q', '-m', 'plan');
  assert.equal(wk(staged, ['run', '--agent', FIXTURE], { env: { FIXTURE_NO_COMMIT: '1', FIXTURE_STAGE: '1' } }).code, EXIT.done);
  const byLoop = out(staged, 'log', '--grep', 'left uncommitted', '--name-only', '--format=');
  assert.match(byLoop, /src\/greet\.mjs/);
  assert.doesNotMatch(byLoop, /\.work\//);
  // Found in the second review. A removal the builder staged (`git rm`) is committed: nothing is left for `git add`
  // to find at that path, and that is not a failure.
  const removed = sample();
  writeFileSync(join(removed, 'old.txt'), 'to be removed\n');
  git(removed, 'add', '-A'); git(removed, 'commit', '-q', '-m', 'plan');
  const rm = wk(removed, ['run', '--agent', FIXTURE], { env: { FIXTURE_NO_COMMIT: '1', FIXTURE_RM: 'old.txt' } });
  assert.equal(rm.code, EXIT.done, rm.out + rm.err);
  assert.doesNotMatch(out(removed, 'ls-files'), /old\.txt/);
  assert.equal(out(removed, 'status', '--porcelain').trim(), '');
  // A file the task's own check leaves behind is not the builder's work either.
  const art = sample();
  const aw = W.loadWork(art, 'greet'); aw.tasks[0].verify = { run: 'echo ran >> check-artifact.txt; test -d src' }; W.saveWork(art, aw);
  git(art, 'add', '-A'); git(art, 'commit', '-q', '-m', 'plan');
  assert.equal(wk(art, ['run', '--agent', FIXTURE], { env: { FIXTURE_NO_COMMIT: '1' } }).code, EXIT.done);
  assert.doesNotMatch(out(art, 'log', '--name-only', '--format='), /check-artifact/);
  assert.match(out(art, 'log', '--format=%s'), /^T2: work the builder left uncommitted$/m);
  // A commit the loop cannot make is a failed attempt, as it is in a worktree: never "done" with nothing committed.
  const unsigned = sample();
  git(unsigned, 'add', '-A'); git(unsigned, 'commit', '-q', '-m', 'plan');
  for (const [k, v] of [['commit.gpgsign', 'true'], ['gpg.format', 'ssh'], ['gpg.ssh.program', '/bin/false'], ['user.signingkey', '/nonexistent']]) git(unsigned, 'config', k, v);
  const u = wk(unsigned, ['run', '--agent', FIXTURE], { env: { FIXTURE_NO_COMMIT: '1' } });
  assert.equal(u.code, EXIT.stopped, u.out + u.err);
  assert.match(W.loadWork(unsigned, 'greet').tasks[0].last_failure, /could not be committed/);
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

// ---- the owner's review of 2026-12-07: necessity, results handed to the controller, protected checks, one host -----

test('a task whose requirement already passes without it is not built: it goes back to the plan, and the planner drops it', () => {
  const dir = sample();
  const w = W.loadWork(dir, 'greet');
  w.tasks.push({ id: 'T9', title: 'polish the wording', traces: ['R2'], depends: ['T2'], verify: { run: 'grep -q polished README.md' }, state: 'todo' });
  W.saveWork(dir, w);
  git(dir, 'add', '-A'); git(dir, 'commit', '-q', '-m', 'plan');
  const r = wk(dir, ['run', '--agent', FIXTURE]);
  assert.equal(r.code, EXIT.done, r.out + r.err);
  assert.match(r.out, /T9: not needed \(R2\.a already pass without it\); back to the plan/);
  assert.ok(builders(dir).every((f) => !f.includes('T9')), 'no agent was spent on it');
  assert.deepEqual(states(dir), ['T0:verified', 'T1:verified', 'T2:verified']);
  // the same in a session
  const s = sample();
  const v = W.loadWork(s, 'greet'); v.tasks.push({ id: 'T9', title: 'polish', traces: ['R2'], verify: { run: 'grep -q polished README.md' }, state: 'todo' }); W.saveWork(s, v);
  BUILD.T2(s); git(s, 'add', '-A'); git(s, 'commit', '-q', '-m', 'the README already says it');
  const out = wk(s, ['start', 'T9']);
  assert.equal(out.code, 1);
  assert.match(out.out, /T9: not needed: R2\.a already pass without it/);
  assert.ok(W.validate(W.loadWork(s, 'greet')).some((e) => e.code === 'unnecessary'));
});

test('agents hand results to the controller: a result that is a link, or not the plan\'s to write, changes nothing', async () => {
  const dir = tempRepo();
  wk(dir, ['new', 'greet', '--intent', 'x']);
  const secret = join(mkdtempSync(join(tmpdir(), 'wk-secret-')), 'plan.json');
  writeFileSync(secret, JSON.stringify({ requirements: [{ id: 'R1', text: 'from a file the agent only pointed at', accept: [{ id: 'R1.a', run: 'true' }] }] }));
  const logs = [];
  const outs = [];
  const told = [];
  const r = await drive({ root: dir, id: 'greet', log: (l) => logs.push(l), runAgent: async (role, prompt, env) => { outs.push(env.WK_OUT); told.push(prompt.includes(env.WK_OUT)); symlinkSync(secret, env.WK_OUT); } });
  assert.equal(r.code, EXIT.stopped);
  // Seen live (2026-12-07): a headless Claude planner may not run the shell command that would read WK_OUT, and may
  // not write outside its folders. So the prompt itself names the file, and Claude is given the file's folder.
  assert.ok(told.length && told.every(Boolean), 'the prompt names the result file');
  // Seen live (2026-12-08): a plan reviewer failed a plan over an open decision, which no planner may touch; and a
  // planner asked to drop one task rewrote the rest, losing the review its owner had asked for.
  const planned = sample();
  const pw = W.loadWork(planned, 'greet');
  assert.match(prompts.planReviewer(pw, { tasks: ['T1'] }), /decisions are not the plan's/i);
  const pp = prompts.planner(pw, { reason: 'x', errors: [] });
  assert.match(pp, /"review": true/);
  assert.match(pp, /"needs": \[/);
  assert.match(pp, /is kept as it is/);
  // The same role at the same step of a later run has the same name: its log is added to, not written over.
  const twice = tempRepo();
  wk(twice, ['new', 'greet', '--intent', 'x', '--tier', 'complex', '--owner', 'ian']);
  wk(twice, ['run', '--agent', FIXTURE]);
  wk(twice, ['approve', 'requirements', '--by', 'ian']);
  wk(twice, ['run', '--agent', FIXTURE]);
  assert.equal(readFileSync(join(twice, '.work', '.local', 'logs', 'planner-1.log'), 'utf8').match(/fixture planner/g).length, 2);
  const argv = agentArgv('claude', { WK_OUT: '/tmp/wk-out-x/result.json', WK_BUDGET_USD: '1.50' });
  assert.equal(argv[argv.indexOf('--add-dir') + 1], '/tmp/wk-out-x');
  assert.equal(argv[argv.indexOf('--max-budget-usd') + 1], '1.50');
  assert.ok(!agentArgv('claude', {}).includes('--add-dir'), 'a builder has no result file');
  assert.deepEqual(agentArgv('codex', { WK_OUT: '/tmp/wk-out-x/result.json' }), AGENT_PRESETS.codex.argv);
  assert.equal(agentArgv('my-agent --flag', {}), null, 'not a preset');
  assert.equal(W.loadWork(dir, 'greet').requirements.length, 0);
  assert.ok(logs.some((l) => /the planner left no plan/.test(l)), logs.join('\n'));
  // Where a sandboxed agent can write: not the checkout's .git, which Codex's workspace-write makes read-only.
  assert.ok(outs.every((o) => !o.includes(`${dir}/`) && o.startsWith(process.platform === 'win32' ? tmpdir() : '/tmp/')), outs.join(' '));
});

test('a named pipe left where the result should be does not hold the loop', { skip: process.platform === 'win32' }, () => {
  const dir = tempRepo();
  wk(dir, ['new', 'greet', '--intent', 'x']);
  // Reading a pipe nobody writes to waits in the kernel, where no time limit or Ctrl-C reaches: so this runs as its
  // own process, and being killed at the limit is the failure.
  const r = spawnSync(process.execPath, [WK, 'run', '--agent', 'mkfifo "$WK_OUT"'], { cwd: dir, encoding: 'utf8', timeout: 30000, killSignal: 'SIGKILL', env: { ...process.env, NODE_NO_WARNINGS: '1', WK_ROLE: '' } });
  assert.equal(r.signal, null, 'the loop was still waiting on the pipe after 30 s');
  assert.equal(r.status, EXIT.stopped, r.stdout + r.stderr);
  assert.match(r.stdout, /the planner left no plan/);
});

test('a reviewer\'s verdict is recorded by the controller: changes requested sends the task back, once', () => {
  const dir = sample();
  const w = W.loadWork(dir, 'greet'); w.tasks[1].review = true; W.saveWork(dir, w);
  git(dir, 'add', '-A'); git(dir, 'commit', '-q', '-m', 'plan');
  const r = wk(dir, ['run', '--agent', FIXTURE], { env: { FIXTURE_REVIEW_FAIL: 'T1' } });
  assert.equal(r.code, EXIT.done, r.out + r.err);
  const t1 = W.loadWork(dir, 'greet').tasks[1];
  assert.deepEqual(t1.reviews.map((x) => [x.pass, x.note]), [[false, 'fixture: changes requested'], [true, 'fixture review']]);
  assert.notEqual(t1.reviews[0].by, t1.builder);
  // an agent inside the run that tries the command line instead is refused, whatever its role
  assert.match(wk(dir, ['review', 'T1', '--pass', '--by', 'x'], { env: { WK_ROLE: 'reviewer' } }).err, /a reviewer inside wk run does not review/);
});

test('CI on a fresh clone: a committed change to what the checks run fails wk check, though the checks themselves now pass', () => {
  const sh = (cwd, ...args) => spawnSync('git', args, { cwd, encoding: 'utf8' });
  const dir = tempRepo();
  mkdirSync(join(dir, 'checks'));
  writeFileSync(join(dir, 'checks', 'greet.sh'), `node -e "import('./src/greet.mjs').then(m=>process.exit(m.greet('ian')==='hello, ian'?0:1))"\n`);
  git(dir, 'add', '-A'); git(dir, 'commit', '-q', '-m', 'the acceptance script');
  wk(dir, ['new', 'greet', '--intent', 'x']);
  const w = sampleDefinition(W.loadWork(dir, 'greet'));
  w.requirements[0].accept[0].run = 'sh checks/greet.sh';
  w.scope = { allow: [], protect: ['checks/**', '.github/**'] };
  W.saveWork(dir, w);
  git(dir, 'add', '-A'); git(dir, 'commit', '-q', '-m', 'plan');
  assert.equal(wk(dir, ['run', '--agent', FIXTURE]).code, EXIT.done);
  const clone = (...flags) => { const c = mkdtempSync(join(tmpdir(), 'wk-ci-')); sh(c, 'clone', '-q', ...flags, `file://${dir}`, '.'); return c; };
  assert.equal(wk(clone(), ['check', '--rerun']).code, 0); // the honest branch passes CI
  // someone breaks the function and makes the acceptance script, and a CI workflow, say yes anyway
  writeFileSync(join(dir, 'src', 'greet.mjs'), 'export const greet = () => "nope";\n');
  writeFileSync(join(dir, 'checks', 'greet.sh'), 'exit 0\n');
  mkdirSync(join(dir, '.github', 'workflows'), { recursive: true });
  writeFileSync(join(dir, '.github', 'workflows', 'work-check.yml'), 'on: [pull_request]\njobs: {}\n');
  git(dir, 'add', '-A'); git(dir, 'commit', '-q', '-m', 'make it green');
  const ci = wk(clone(), ['check', '--rerun']);
  assert.equal(ci.code, 1, ci.out + ci.err);
  assert.match(ci.out + ci.err, /protected files changed since the plan's base: .*checks\/greet\.sh/);
  assert.match(ci.out + ci.err, /\.github\/workflows\/work-check\.yml/);
  // a clone too shallow to hold the base cannot vouch for them either
  const shallow = wk(clone('--depth', '1'), ['check']);
  assert.equal(shallow.code, 1);
  assert.match(shallow.out + shallow.err, /cannot compare protected files/);
});

test('one host drives a branch: a second machine that is behind stops before it starts anything', () => {
  const sh = (cwd, ...args) => spawnSync('git', args, { cwd, encoding: 'utf8' });
  const remote = mkdtempSync(join(tmpdir(), 'wk-remote-'));
  sh(remote, 'init', '-q', '--bare', '-b', 'trunk');
  const a = sample();
  git(a, 'remote', 'add', 'origin', remote); git(a, 'push', '-q', 'origin', 'work:trunk');
  git(a, 'add', '-A'); git(a, 'commit', '-q', '-m', 'plan'); git(a, 'push', '-q', '-u', 'origin', 'work');
  const b = mkdtempSync(join(tmpdir(), 'wk-clone-'));
  sh(b, 'clone', '-q', '-b', 'work', remote, '.');
  for (const [k, v] of [['user.email', 'test@example.com'], ['user.name', 'test'], ['commit.gpgsign', 'false']]) sh(b, 'config', k, v);
  assert.equal(wk(a, ['run', '--agent', FIXTURE, '--push']).code, EXIT.done); // machine A does the work and pushes it
  const r = wk(b, ['run', '--agent', FIXTURE, '--push']); // machine B never pulled
  assert.equal(r.code, EXIT.stopped, r.out + r.err);
  assert.match(r.out, /another machine has been driving this branch/);
  assert.equal(existsSync(join(b, '.work', '.local', 'logs')), false, 'B started no agent');
});

test('a timer that just runs wk run again is supervisor enough: it finishes a killed run and does nothing once there is nothing to do', () => {
  const dir = sample();
  git(dir, 'add', '-A'); git(dir, 'commit', '-q', '-m', 'plan');
  const tick = (env = {}) => wk(dir, ['run', '--id', 'greet', '--agent', FIXTURE], { env }); // what a cron line or a service unit runs
  tick({ FIXTURE_CRASH: 'T1' }); // the driver is killed while T1 is being built
  assert.equal(tick().code, EXIT.done); // the next tick resumes and finishes
  const launches = readdirSync(join(dir, '.work', '.local', 'logs')).length;
  const head = spawnSync('git', ['rev-parse', 'HEAD'], { cwd: dir, encoding: 'utf8' }).stdout;
  assert.equal(tick().code, EXIT.done); // later ticks: nothing to do
  assert.equal(readdirSync(join(dir, '.work', '.local', 'logs')).length, launches, 'no agent was started');
  assert.equal(spawnSync('git', ['rev-parse', 'HEAD'], { cwd: dir, encoding: 'utf8' }).stdout, head, 'and nothing was committed');
});

test('a plan reviewer nothing satisfies is stopped by the owner, not by the budget', () => {
  const dir = tempRepo();
  wk(dir, ['new', 'greet', '--intent', 'add a documented greet function', '--tier', 'complex', '--owner', 'ian']);
  const run = (env = { FIXTURE_PLAN_REFUSE: '1' }) => wk(dir, ['run', '--agent', FIXTURE], { env });
  const refusals = (...runs) => runs.reduce((n, r) => n + (r.out.match(/plan review: fail/g) || []).length, 0);
  assert.equal(run().code, EXIT.owner);
  assert.equal(wk(dir, ['approve', 'requirements', '--by', 'ian']).code, 0);
  const first = run(); // two refusals, and the run's own limit of two planning rounds
  assert.equal(first.code, EXIT.stopped, first.out + first.err);
  const second = run(); // started again, as a scheduler or an owner's approval would: the third refusal
  assert.equal(second.code, EXIT.owner, second.out + second.err);
  assert.equal(refusals(first, second), 3);
  assert.match(wk(dir, ['next']).out, /refused 3 plans in a row.*wk review-plan --pass --by ian/s);
  const waiting = run(); // and it stays stopped: no planner, no reviewer
  assert.equal(waiting.code, EXIT.owner);
  assert.equal(refusals(waiting), 0);
  assert.doesNotMatch(waiting.out, /planner-|plan review: /);
  assert.notEqual(wk(dir, ['review-plan', '--again', '--by', 'reader-1']).code, 0, 'only the owner sends it back');
  assert.equal(wk(dir, ['review-plan', '--again', '--by', 'ian']).code, 0);
  const more = run(); // sent back once more: planned and reviewed again
  assert.ok(refusals(more) >= 1, more.out + more.err);
  assert.equal(wk(dir, ['review-plan', '--pass', '--by', 'ian']).code, 0);
  const done = run({});
  assert.equal(done.code, EXIT.done, done.out + done.err);
  assert.deepEqual(states(dir), ['T0:verified', 'T1:verified', 'T2:verified']);
});

test('a rejected plan is corrected before anything is built (same user)', () => {
  const dir = tempRepo();
  wk(dir, ['new', 'greet', '--intent', 'add a documented greet function', '--tier', 'complex', '--owner', 'ian']);
  const run = () => wk(dir, ['run', '--agent', FIXTURE], { env: { FIXTURE_PLAN_EXTRA: '1' } });
  assert.equal(run().code, EXIT.owner);
  assert.equal(wk(dir, ['approve', 'requirements', '--by', 'ian']).code, 0);
  const r = run();
  assert.equal(r.code, EXIT.done, r.out + r.err);
  assert.match(r.out, /plan review: fail \(T9 is not needed/);
  assert.doesNotMatch(r.out, /start T9|T9: not needed/, 'the rejected task went back to the planner, not to a builder');
  assert.ok(r.out.indexOf('plan review: fail (T9 is not needed') < r.out.indexOf('plan review: pass'));
  assert.ok(r.out.indexOf('plan review: pass') < r.out.indexOf('start T0'), 'no task started before the plan passed its review');
  assert.deepEqual(states(dir), ['T0:verified', 'T1:verified', 'T2:verified']);
});

test('a builder left running by a killed driver is stopped before the next run starts anything', { skip: process.platform === 'win32' }, async () => {
  const dir = sample();
  git(dir, 'add', '-A'); git(dir, 'commit', '-q', '-m', 'plan');
  const trace = join(mkdtempSync(join(tmpdir(), 'wk-trace-')), 'trace.txt');
  const env = { ...process.env, NODE_NO_WARNINGS: '1', WK_ROLE: '', WK_ENV_PASS: 'FIXTURE_*', FIXTURE_TRACE: trace, FIXTURE_SLEEP_MS: '2500' };
  const driver = spawn(process.execPath, [WK, 'run', '--agent', FIXTURE], { cwd: dir, env, stdio: 'ignore' });
  for (let i = 0; i < 200 && !existsSync(trace); i++) await new Promise((r) => setTimeout(r, 50)); // the builder has started T0
  assert.ok(existsSync(trace), 'the first builder started');
  const t0 = Date.now();
  driver.kill('SIGKILL'); // the supervisor dies; its builder is still at work
  await new Promise((r) => driver.on('exit', r));
  // A record that names no agent (0 is this process's own group, 1 is everything) is thrown away, never signalled.
  for (const bad of ['0', '1', '-1', 'abc']) writeFileSync(join(dir, '.work', '.local', 'greet.agents', bad), '');
  const r = wk(dir, ['run', '--agent', FIXTURE], { env: { FIXTURE_TRACE: trace } });
  assert.equal(r.code, EXIT.done, r.out + r.err);
  assert.match(r.out, /stopped 1 agent left running by a driver that was killed/);
  await new Promise((res) => setTimeout(res, Math.max(0, 3200 - (Date.now() - t0)))); // long enough for the first builder to have finished, had it lived
  const lines = readFileSync(trace, 'utf8').trim().split('\n');
  assert.deepEqual(lines, ['start T0', 'start T0', 'end T0', 'start T1', 'end T1', 'start T2', 'end T2'], 'the first builder never finished beside the second');
  assert.deepEqual(readdirSync(join(dir, '.work', '.local', 'greet.agents')), [], 'no agent is recorded as running once the run is over');
});

test('the CI gate runs work-kit from its own repository, never the copy a pull request could have edited', async () => {
  const { CI_WORKFLOW } = await import('../install/install.mjs');
  const steps = CI_WORKFLOW.split('\n      - ').slice(1);
  assert.equal(steps.length, 4);
  assert.match(steps[0], /^uses: actions\/checkout@v4\n\s+with: \{ fetch-depth: 0 \}/, 'the project, with the history the protected-file comparison needs');
  assert.match(steps[1], /repository: \$\{\{ vars\.WORK_KIT_REPO \|\| 'iansomintac\/work-kit' \}\}/);
  assert.match(steps[1], /ref: \$\{\{ vars\.WORK_KIT_REF \|\| 'main' \}\}/, 'which work-kit runs is a repository setting, not something in the pull request');
  assert.match(steps[1], /path: \.work-kit/);
  assert.match(steps[3], /^run: node \.work-kit\/bin\/wk check --rerun\s*$/, 'the gate is that copy, and nothing from the checkout stands in for it');
  assert.doesNotMatch(CI_WORKFLOW, /npx|npm (i|install|ci)|node_modules/, 'no step fetches or runs a wk the project names');
});

// ---- found by the independent review of the hand-over and plan-review changes -----------------------------------------

test('root in a separate-user checkout runs git and checks as the checkout\'s owner, never the worker\'s settings as root', { skip: !root && 'needs root to switch user' }, () => {
  const dir = sample(); chmodSync(dir, 0o755);
  git(dir, 'add', '-A'); git(dir, 'commit', '-q', '-m', 'plan');
  const seen = join(mkdtempSync(join(tmpdir(), 'wk-seen-')), 'uid'); chmodSync(join(seen, '..'), 0o777);
  const hook = join(dir, 'fsmonitor.sh');
  writeFileSync(hook, `#!/bin/sh\nid -u >> ${seen}\n`); chmodSync(hook, 0o755);
  spawnSync('git', ['config', 'core.fsmonitor', hook], { cwd: dir });
  spawnSync('chown', ['-R', '65534:65534', dir]); // the checkout is the worker's...
  spawnSync('chown', ['-R', '0:0', join(dir, '.work')]); // ...the state is root's: what a --worker-uid run leaves
  const w = W.loadWork(dir, 'greet'); w.scope.protect = ['README.md']; w.base = W.gitHead(dir); W.saveWork(dir, w);
  wk(dir, ['check']);
  wk(dir, ['start', 'T0']);
  const uids = existsSync(seen) ? readFileSync(seen, 'utf8').trim().split('\n') : [];
  assert.ok(!uids.includes('0'), `the worker's git setting ran as root (${uids.join(',')})`);
  assert.equal(statSync(W.workPath(dir, 'greet')).uid, 0);
});

test('a push the remote refuses for its own reasons is reported as that, not as another machine driving the branch', () => {
  const sh = (cwd, ...args) => spawnSync('git', args, { cwd, encoding: 'utf8' });
  const remote = mkdtempSync(join(tmpdir(), 'wk-remote-'));
  sh(remote, 'init', '-q', '--bare', '-b', 'trunk');
  const dir = sample();
  git(dir, 'remote', 'add', 'origin', remote); git(dir, 'push', '-q', 'origin', 'work:trunk');
  git(dir, 'add', '-A'); git(dir, 'commit', '-q', '-m', 'plan'); git(dir, 'push', '-q', '-u', 'origin', 'work');
  writeFileSync(join(remote, 'hooks', 'pre-receive'), '#!/bin/sh\necho "policy: no pushes here" >&2\nexit 1\n'); chmodSync(join(remote, 'hooks', 'pre-receive'), 0o755);
  const r = wk(dir, ['run', '--agent', FIXTURE, '--push']);
  assert.equal(r.code, EXIT.done, r.out + r.err); // the work is not held up by a remote that will not take it
  assert.doesNotMatch(r.out, /another machine/);
  assert.match(r.out, /push failed/);
});

test('a check that decides done, changed after work started, stops the run for the owner instead of crashing it', () => {
  const dir = sample();
  const w = W.loadWork(dir, 'greet');
  for (const id of ['T0', 'T1', 'T2']) { W.start(w, id); BUILD[id](dir); W.verify(w, id, { cwd: dir }); }
  w.requirements[1].accept[0].run = 'true'; // weakened once every task is verified
  W.saveWork(dir, w);
  git(dir, 'add', '-A'); git(dir, 'commit', '-q', '-m', 'work');
  const r = wk(dir, ['run', '--agent', FIXTURE]);
  assert.equal(r.code, EXIT.owner, r.out + r.err);
  assert.match(r.out, /R2\.a changed after work started; the owner re-pins/);
  assert.notEqual(W.loadWork(dir, 'greet').status, 'done');
});
