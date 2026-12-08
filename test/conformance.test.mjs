// Cross-platform conformance: the same initiative reaches the same verified end state whichever driver moves it.
//   process driver   `wk run --agent "<command>"`: the path `claude -p` and `codex exec` take (presets only swap the command)
//   in-process driver `drive()` from lib/driver.mjs with an async launcher: the path the Yunagi Hours service takes
//   session driver   an interactive session kept going by the Stop hook (Claude Code and Codex share its JSON shape)
// The agent is a scripted fixture, so the run costs nothing; the checks, state and hooks are the real ones.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import * as W from '../lib/work.mjs';
import { drive } from '../lib/driver.mjs';
import { tempRepo, wk, KIT, sampleDefinition, BUILD, git } from './helpers.mjs';

const FIXTURE = `"${process.execPath}" "${join(KIT, 'test', 'fixtures', 'agent.mjs')}"`;

function endState(dir, id) {
  const w = W.loadWork(dir, id);
  return { status: w.status, tasks: w.tasks.map((t) => `${t.id}:${t.state}`), reconciled: w.reconciliations.at(-1)?.results.map((r) => `${r.accept}:${r.ok}`) };
}
const EXPECTED = { status: 'done', tasks: ['T0:verified', 'T1:verified', 'T2:verified'], reconciled: ['R1.a:true', 'R2.a:true'] };

function newComplex(dir) {
  assert.equal(wk(dir, ['new', 'greet', '--intent', 'add a documented greet function', '--tier', 'complex', '--owner', 'ian']).code, 0);
}

test('process driver (claude -p / codex exec path): complex initiative, one owner approval, crash and resume', () => {
  const dir = tempRepo();
  newComplex(dir);
  const run = (env = {}) => wk(dir, ['run', '--agent', FIXTURE], { env });
  // 1. the planner defines done; the loop stops for the owner's approval (the one human intervention)
  const r1 = run();
  assert.equal(r1.code, 2, r1.out + r1.err);
  assert.match(r1.out, /approve-requirements/);
  assert.equal(wk(dir, ['approve', 'requirements', '--by', 'ian']).code, 0);
  // 2. the session is killed in the middle of T1
  const r2 = run({ FIXTURE_CRASH: 'T1' });
  assert.notEqual(r2.code, 0);
  assert.equal(W.loadWork(dir, 'greet').tasks[1].state, 'doing');
  // 3. a new process, no memory, picks up from the committed file
  assert.match(wk(dir, ['next']).out, /^resume T1/);
  const r3 = run();
  assert.equal(r3.code, 0, r3.out + r3.err);
  assert.deepEqual(endState(dir, 'greet'), EXPECTED);
  assert.equal(wk(dir, ['check', '--rerun']).code, 0);
});

test('in-process driver (Yunagi Hours path): same end state through the library API', async () => {
  const dir = tempRepo();
  newComplex(dir);
  const launches = [];
  const runAgent = async (role, prompt, env) => {
    launches.push(`${role}:${env.WK_TASK}`);
    const r = spawnSync(process.execPath, [join(KIT, 'test', 'fixtures', 'agent.mjs')], { cwd: dir, input: prompt, env: { ...process.env, ...env, NODE_NO_WARNINGS: '1' } });
    return r.status;
  };
  const first = await drive({ root: dir, id: 'greet', runAgent });
  assert.equal(first.code, 2);
  const w = W.loadWork(dir, 'greet'); W.approve(w, 'requirements', { by: 'ian' }); W.saveWork(dir, w);
  const second = await drive({ root: dir, id: 'greet', runAgent });
  assert.equal(second.code, 0);
  assert.deepEqual(endState(dir, 'greet'), EXPECTED);
  assert.deepEqual(launches, ['planner:', 'planner:', 'plan-reviewer:', 'builder:T0', 'builder:T1', 'builder:T2']);
});

test('session driver (Stop hook path): an interactive session is kept going until the outcome is reconciled', () => {
  const dir = tempRepo();
  assert.equal(wk(dir, ['new', 'greet', '--intent', 'add a documented greet function']).code, 0);
  const w = sampleDefinition(W.loadWork(dir, 'greet')); W.saveWork(dir, w);
  const ss = wk(dir, ['hook', 'session-start'], { input: JSON.stringify({ cwd: dir }) });
  assert.match(ss.out, /next: start T0/);
  let turns = 0;
  for (;;) {
    const stop = wk(dir, ['hook', 'stop'], { input: JSON.stringify({ cwd: dir, stop_hook_active: turns > 0 }) });
    if (!stop.out) break; // the session may end
    const reason = JSON.parse(stop.out).reason;
    const m = /Next: (\w[\w-]*)(?: (T\d+))?/.exec(reason);
    assert.ok(m, reason);
    turns++;
    // the "session" follows the instruction with the same commands any agent uses
    if (m[1] === 'start' || m[1] === 'resume') { wk(dir, ['start', m[2]]); BUILD[m[2]](dir); git(dir, 'add', '-A'); git(dir, 'commit', '-q', '-m', m[2]); wk(dir, ['verify', m[2]]); }
    else if (m[1] === 'reconcile') wk(dir, ['reconcile']);
    else assert.fail(`unexpected ${m[1]}`);
    assert.ok(turns < 10);
  }
  assert.equal(turns, 4); // T0, T1, T2, reconcile
  assert.deepEqual(endState(dir, 'greet'), EXPECTED);
});

test('drivers agree on failure handling: a flaky task is retried, a broken one parks and blocks its dependants', () => {
  const flaky = tempRepo();
  wk(flaky, ['new', 'greet', '--intent', 'x']); W.saveWork(flaky, sampleDefinition(W.loadWork(flaky, 'greet')));
  const r = wk(flaky, ['run', '--agent', FIXTURE], { env: { FIXTURE_FLAKY: 'T1' } });
  assert.equal(r.code, 0, r.out);
  assert.equal(W.loadWork(flaky, 'greet').tasks[1].attempts, 1);
  const broken = tempRepo();
  wk(broken, ['new', 'greet', '--intent', 'x']); W.saveWork(broken, sampleDefinition(W.loadWork(broken, 'greet')));
  const b = wk(broken, ['run', '--agent', FIXTURE], { env: { FIXTURE_BROKEN: 'T1' } });
  assert.equal(b.code, 3);
  assert.match(b.out, /parked .*T1.*blocked behind them: T2/);
  assert.equal(W.loadWork(broken, 'greet').status, 'active');
});

test('simple changes stay simple: no state file, hooks silent, nothing to run', () => {
  const dir = tempRepo();
  for (const ev of ['session-start', 'stop']) assert.equal(wk(dir, ['hook', ev], { input: JSON.stringify({ cwd: dir }) }).out, '');
  assert.equal(wk(dir, ['check']).code, 0);
});

test('the Stop hook lets a session end when nothing moved, or when only the owner can act', () => {
  const dir = tempRepo();
  wk(dir, ['new', 'greet', '--intent', 'x']); W.saveWork(dir, sampleDefinition(W.loadWork(dir, 'greet')));
  const stop = () => wk(dir, ['hook', 'stop'], { input: JSON.stringify({ cwd: dir }) }).out;
  assert.match(stop(), /"decision":"block"/);
  assert.equal(stop(), ''); // no progress since the last nudge: no loop
  const w = W.loadWork(dir, 'greet'); W.decide(w, 'D1', { question: 'deploy?', kind: 'deploy' }); w.tasks[0].needs = ['D1']; W.saveWork(dir, w);
  assert.equal(stop(), ''); // ask-owner is not something the session can do
  assert.equal(wk(dir, ['hook', 'stop'], { input: JSON.stringify({ cwd: dir }), env: { WK_AUTOCONTINUE: '0' } }).out, '');
});

test('the pre-tool hook refuses a force push and a push to the default branch, in either tool', () => {
  const dir = tempRepo();
  const ask = (command) => wk(dir, ['hook', 'pre-tool'], { input: JSON.stringify({ cwd: dir, tool_name: 'Bash', tool_input: { command } }) }).out;
  assert.match(ask('git push --force origin feature'), /"permissionDecision":"deny"/);
  assert.match(ask('git push origin main'), /deny/);
  assert.equal(ask('git push -u origin claude/feature'), '');
  assert.equal(ask('ls'), '');
});

test('a builder inside wk run cannot verify, review or approve its own work', () => {
  const dir = tempRepo();
  wk(dir, ['new', 'greet', '--intent', 'x']); W.saveWork(dir, sampleDefinition(W.loadWork(dir, 'greet')));
  wk(dir, ['start', 'T0']);
  const r = wk(dir, ['verify', 'T0'], { env: { WK_ROLE: 'builder' } });
  assert.notEqual(r.code, 0);
  assert.match(r.err, /the driver verifies/);
  assert.equal(W.loadWork(dir, 'greet').tasks[0].attempts ?? 0, 0);
});

test('the method says talk is not permission to build, routes by kind of request, names every skill and only skills that exist, and stays short', () => {
  const block = /<!-- work-kit:method start -->([\s\S]*?)<!-- work-kit:method end -->/.exec(readFileSync(join(KIT, 'AGENTS.md'), 'utf8'))[1];
  assert.match(block, /not permission to build/);
  const skills = readdirSync(join(KIT, 'skills'));
  for (const s of skills) assert.ok(block.includes(`\`${s}\``), `the method never names the ${s} skill`);
  // a hyphenated name in backticks is a skill name: a renamed or removed skill must not linger here
  for (const [, name] of block.matchAll(/`([a-z]+(?:-[a-z]+)+)`/g)) assert.ok(skills.includes(name), `the method names ${name}, which is not a skill`);
  for (const kind of ['unclear', 'broken', 'already exists']) assert.ok(block.includes(kind), `no route for "${kind}"`);
  const words = block.trim().split(/\s+/).length;
  assert.ok(words <= 520, `the always-loaded method is ${words} words; every session pays for each one`);
});
