// The contract's rules, one at a time. Each test names the failure it prevents.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as W from '../lib/work.mjs';
import { tempRepo, write, git, sampleDefinition, BUILD } from './helpers.mjs';

const fresh = (tier = 'standard') => sampleDefinition(W.newWork({ id: 'greet', intent: 'add a documented greet function', tier, owner: 'ian' }));
const codes = (w) => W.validate(w).map((e) => e.code);

test('a well-formed plan validates', () => {
  assert.deepEqual(W.validate(fresh()), []);
});

test('detects a missing requirement: an ask no requirement covers', () => {
  const w = fresh();
  w.asks.push({ id: 'A3', text: 'and a farewell function', covered_by: [] });
  assert.ok(codes(w).includes('missing-requirement'));
  w.asks[2].excluded = 'owner said later';
  assert.ok(!codes(w).includes('missing-requirement'));
});

test('rejects unjustified work: a task that traces nothing', () => {
  const w = fresh();
  w.tasks.push({ id: 'T9', title: 'refactor the logger while here', verify: { run: 'true' } });
  assert.ok(codes(w).includes('unjustified'));
  assert.throws(() => W.start(w, 'T0'), /plan has problems/);
});

test('a prerequisite is justified only through a task that serves a requirement, and must be depended on', () => {
  const w = fresh();
  w.tasks[1].depends = [];
  assert.ok(codes(w).includes('order'));
});

test('every must requirement needs an observable acceptance check and a path to meet it', () => {
  const w = fresh();
  w.requirements.push({ id: 'R3', must: true, text: 'fast', accept: [] });
  w.asks[0].covered_by.push('R3');
  assert.ok(codes(w).includes('untestable'));
  w.requirements[2].accept = [{ id: 'R3.a', run: 'true' }];
  assert.ok(codes(w).includes('uncovered'));
  w.requirements[2].gap = false; // inspection showed it is already met; reconcile still checks it
  assert.deepEqual(W.validate(w), []);
});

test('dependency cycles are refused', () => {
  const w = fresh();
  w.tasks[0].depends = ['T2'];
  assert.ok(codes(w).includes('cycle'));
});

test('enforces dependency order', () => {
  const dir = tempRepo();
  const w = fresh();
  assert.throws(() => W.start(w, 'T1'), /depends on T0/);
  assert.equal(W.next(w).task, 'T0');
  W.start(w, 'T0');
  BUILD.T0(dir);
  assert.equal(W.verify(w, 'T0', { cwd: dir }).ok, true);
  assert.equal(W.next(w).task, 'T1');
});

test('verification runs the check itself: a claim is not evidence', () => {
  const dir = tempRepo();
  const w = fresh();
  W.start(w, 'T0');
  // the builder says it is done but made nothing
  const v = W.verify(w, 'T0', { cwd: dir });
  assert.equal(v.ok, false);
  assert.equal(w.tasks[0].state, 'failed');
  assert.match(W.next(w).reason, /retry 2 of 2/);
});

test('two failed attempts park a task and block what depends on it', () => {
  const dir = tempRepo();
  const w = fresh();
  for (let i = 0; i < 2; i++) { W.start(w, 'T0'); W.verify(w, 'T0', { cwd: dir }); }
  assert.equal(w.tasks[0].state, 'parked');
  assert.deepEqual([...W.blockedTasks(w)].sort(), ['T1', 'T2']);
  assert.equal(W.next(w).action, 'stop');
});

test('recovers interrupted work: a task left doing is resumed first', () => {
  const w = fresh();
  W.start(w, 'T0'); // the session dies here
  const again = JSON.parse(JSON.stringify(w)); // a new session reads the committed file
  assert.deepEqual([W.next(again).action, W.next(again).task], ['resume', 'T0']);
  assert.doesNotThrow(() => W.start(again, 'T0'));
});

test('prevents false completion: all tasks verified is not done until the outcome passes', () => {
  const dir = tempRepo();
  const w = fresh();
  w.requirements[1].accept[0].run = 'grep -q "greet(name) returns" README.md'; // stricter than T2's own check
  w.tasks[2].verify = { run: 'grep -q greet README.md' };
  for (const id of ['T0', 'T1', 'T2']) { W.start(w, id); if (id === 'T2') write(dir, 'README.md', 'greet is here\n'); else BUILD[id](dir); assert.equal(W.verify(w, id, { cwd: dir }).ok, true, id); }
  assert.equal(W.next(w).action, 'reconcile');
  const rec = W.reconcile(w, { cwd: dir });
  assert.equal(rec.ok, false);
  assert.deepEqual(rec.failing, ['R2.a']);
  assert.equal(w.status, 'active');
  const n = W.next(w);
  assert.equal(n.action, 'gap');
  assert.deepEqual(n.failing, ['R2.a']);
  // the gap is closed by a new traced task, then the outcome passes
  w.tasks.push({ id: 'T3', title: 'document what greet returns', traces: ['R2'], depends: ['T2'], verify: { accept: 'R2.a' } });
  assert.equal(W.next(w).task, 'T3');
  W.start(w, 'T3'); BUILD.T2(dir); W.verify(w, 'T3', { cwd: dir });
  assert.equal(W.reconcile(w, { cwd: dir }).ok, true);
  assert.equal(w.status, 'done');
  assert.equal(W.next(w).action, 'done');
});

test('complex work defines done and gets it approved before tasks; a later change voids the approval', () => {
  const w = W.newWork({ id: 'big', intent: 'x', tier: 'complex', owner: 'ian' });
  const tasks = fresh().tasks;
  Object.assign(w, { asks: fresh().asks, requirements: fresh().requirements, tasks: [] });
  assert.equal(W.next(w).action, 'approve-requirements');
  assert.throws(() => W.approve(w, 'requirements', { by: 'agent' }), /only the owner/);
  W.approve(w, 'requirements', { by: 'ian' });
  w.tasks = tasks;
  assert.deepEqual(W.validate(w), []);
  w.requirements[0].text = 'greet(name) returns "hi, <name>"';
  assert.equal(W.next(w).action, 'approve-requirements');
  assert.ok(codes(w).includes('unapproved'));
});

test('owner-only decisions stop the work that needs them, and only the owner answers', () => {
  const w = fresh();
  W.decide(w, 'D1', { question: 'publish to npm?', kind: 'publish' });
  w.tasks[2].needs = ['D1'];
  w.tasks[0].state = 'verified'; w.tasks[0].evidence = [{ ok: true, check: 'test -d src' }];
  w.tasks[1].state = 'verified'; w.tasks[1].evidence = [{ ok: true }];
  assert.equal(W.next(w).action, 'ask-owner');
  assert.throws(() => W.decide(w, 'D1', { choice: 'yes', by: 'agent' }), /only the owner/);
  W.decide(w, 'D1', { choice: 'yes', by: 'ian' });
  assert.equal(W.next(w).task, 'T2');
  W.decide(w, 'D2', { question: 'name the helper', kind: 'reversible', choice: 'fmt', by: 'agent' }); // agent may
});

test('independent review: the builder cannot review its own task', () => {
  const dir = tempRepo();
  const w = fresh();
  w.tasks[0].review = true;
  W.start(w, 'T0', { by: 'builder-1' }); BUILD.T0(dir); W.verify(w, 'T0', { cwd: dir });
  assert.equal(w.tasks[0].state, 'review');
  assert.throws(() => W.review(w, 'T0', { by: 'builder-1', pass: true }), /must not be the builder/);
  W.review(w, 'T0', { by: 'reviewer-1', pass: true });
  assert.equal(w.tasks[0].state, 'verified');
});

test('scope: changes outside the declared paths fail verification', () => {
  const dir = tempRepo();
  const w = fresh();
  w.base = git(dir, 'rev-parse', 'HEAD');
  w.scope.allow = ['src/**', 'README.md'];
  W.start(w, 'T0'); BUILD.T0(dir); write(dir, 'deploy/prod.yml', 'x');
  const v = W.verify(w, 'T0', { cwd: dir });
  assert.equal(v.ok, false);
  assert.match(v.reason, /outside scope: deploy\/prod.yml/);
});

test('budget: spend at the cap stops the work', () => {
  const w = fresh();
  w.budget.max_cost_usd = 1;
  W.addCost(w, { usd: 0.6 }); W.addCost(w, { usd: 0.5 });
  assert.equal(W.next(w).action, 'stop');
  assert.match(W.next(w).reason, /budget/);
});

test('integrity (CI): hand-marked state, a swapped check or an unreconciled done is caught', () => {
  const dir = tempRepo();
  const w = fresh();
  w.tasks[0].state = 'verified'; // edited by hand
  assert.match(W.integrity(w, { cwd: dir }).join('\n'), /T0: marked verified without passing evidence/);
  w.tasks[0].evidence = [{ ok: true, check: 'test -d src' }];
  assert.deepEqual(W.integrity(w, { cwd: dir }), []);
  w.tasks[0].verify.run = 'true'; // swapped for a check that cannot fail
  assert.match(W.integrity(w, { cwd: dir }).join('\n'), /current check/);
  w.tasks[0].verify.run = 'test -d src';
  assert.match(W.integrity(w, { cwd: dir, rerun: true }).join('\n'), /T0: check fails now/); // src/ never existed
  w.status = 'done';
  assert.match(W.integrity(w, { cwd: dir }).join('\n'), /without a passing reconciliation/);
});

test('human acceptance needs the owner, recorded', () => {
  const dir = tempRepo();
  const w = fresh();
  w.requirements[1].accept.push({ id: 'R2.look', human: 'the README reads well' });
  for (const id of ['T0', 'T1', 'T2']) { W.start(w, id); BUILD[id](dir); W.verify(w, id, { cwd: dir }); }
  assert.deepEqual(W.reconcile(w, { cwd: dir }).failing, ['R2.look']);
  assert.throws(() => W.approve(w, 'R2.look', { by: 'agent' }), /only the owner/);
  W.approve(w, 'R2.look', { by: 'ian' });
  assert.equal(W.reconcile(w, { cwd: dir }).ok, true);
});

test('the builder packet carries the purpose, the check and a previous failure', () => {
  const w = fresh();
  w.tasks[1].last_failure = 'check failed (exit 1)';
  const p = W.packet(w, 'T1');
  assert.match(p, /Serves: R1/);
  assert.match(p, /Done when:/);
  assert.match(p, /PREVIOUS ATTEMPT FAILED/);
  assert.match(p, /reuse what the codebase, the standard library or an installed dependency already has/); // smallest change
  assert.match(p, /anything you skipped and any risk/);
});

test('the published schema and types agree with the library (no drift)', async () => {
  const { readFileSync } = await import('node:fs');
  const schema = JSON.parse(readFileSync(new URL('../schemas/work.schema.json', import.meta.url), 'utf8'));
  assert.deepEqual(schema.$defs.task.properties.state.enum, W.TASK_STATES);
  assert.deepEqual(schema.properties.tier.enum, W.TIERS);
  assert.equal(schema.properties.schema.const, W.SCHEMA);
  const dts = readFileSync(new URL('../contracts/work.d.ts', import.meta.url), 'utf8');
  for (const s of W.TASK_STATES) assert.ok(dts.includes(`'${s}'`), s);
  const w = fresh();
  for (const k of schema.required) assert.ok(k in w, `newWork() lacks required ${k}`);
});

test('an outcome waiting only on the owner\'s acceptance asks the owner instead of inventing work', () => {
  const dir = tempRepo();
  const w = fresh();
  w.requirements[1].accept.push({ id: 'R2.look', human: 'the README reads well' });
  for (const id of ['T0', 'T1', 'T2']) { W.start(w, id); BUILD[id](dir); W.verify(w, id, { cwd: dir }); }
  W.reconcile(w, { cwd: dir });
  const n = W.next(w);
  assert.equal(n.action, 'ask-owner');
  assert.deepEqual(n.acceptance, ['R2.look']);
});

test('a parked task reopens once with a reason; a second reopen needs the owner', () => {
  const dir = tempRepo();
  const w = fresh();
  for (let i = 0; i < 2; i++) { W.start(w, 'T0'); W.verify(w, 'T0', { cwd: dir }); }
  assert.equal(w.tasks[0].state, 'parked');
  assert.throws(() => W.reopen(w, 'T0', { by: 'agent' }), /reason/);
  W.reopen(w, 'T0', { by: 'agent', why: 'debugging round: src/ was never created; fixed the builder' });
  assert.deepEqual([w.tasks[0].state, w.tasks[0].attempts], ['todo', 0]);
  for (let i = 0; i < 2; i++) { W.start(w, 'T0'); W.verify(w, 'T0', { cwd: dir }); }
  assert.throws(() => W.reopen(w, 'T0', { by: 'agent', why: 'again' }), /owner/);
  W.reopen(w, 'T0', { by: 'ian', why: 'try once more' });
  assert.equal(w.tasks[0].state, 'todo');
});

test('status lists every open owner decision, needed by a task or not', () => {
  const w = fresh();
  W.decide(w, 'D1', { question: 'merge to main?', kind: 'merge-default-branch' });
  W.decide(w, 'D2', { question: 'rename later?', kind: 'reversible' });
  const s = W.summary(w);
  assert.match(s, /owner decision D1 \(merge-default-branch\): merge to main\?/);
  assert.doesNotMatch(s, /D2/);
});

test('a reversible decision a task needs is the agent\'s to make, not a stop for the owner', () => {
  const w = fresh();
  W.decide(w, 'D1', { question: 'which date format?', kind: 'reversible' });
  w.tasks[0].needs = ['D1'];
  const n = W.next(w);
  assert.equal(n.action, 'decide');
  assert.deepEqual(n.decisions, ['D1']);
  W.decide(w, 'D1', { choice: 'ISO 8601', by: 'agent' });
  assert.equal(W.next(w).task, 'T0');
});

test('checks are pinned once work starts: weakening one blocks done and fails CI until the owner re-pins', () => {
  const dir = tempRepo();
  const w = fresh();
  for (const id of ['T0', 'T1']) { W.start(w, id); BUILD[id](dir); W.verify(w, id, { cwd: dir }); }
  W.start(w, 'T2');
  w.requirements[1].accept[0].run = 'true'; // R2.a weakened mid-flight, README never written
  w.tasks[2].verify = { run: 'true' };
  W.verify(w, 'T2', { cwd: dir });
  assert.throws(() => W.reconcile(w, { cwd: dir }), /changed after work started/);
  const p = W.integrity(w, { cwd: dir }).join('\n');
  assert.match(p, /acceptance R2.a changed after work started/);
  assert.match(p, /T2: its check changed after it started/);
  assert.throws(() => W.approve(w, 'checks', { by: 'agent' }), /only the owner/);
  W.approve(w, 'checks', { by: 'ian' });
  assert.deepEqual(W.integrity(w, { cwd: dir }), []);
});

test('a verified task can be verified again to refresh its evidence', () => {
  const dir = tempRepo();
  const w = fresh();
  W.start(w, 'T0'); BUILD.T0(dir); W.verify(w, 'T0', { cwd: dir });
  assert.equal(W.verify(w, 'T0', { cwd: dir }).ok, true);
  assert.equal(w.tasks[0].evidence.length, 2);
  assert.throws(() => W.verify(w, 'T1', { cwd: dir }), /start it first/);
});

// ---- semantic planning (the owner's review of 2026-12-07) ----------------------------------------------------------

test('complex work: each task says why its requirement needs it, and a repeat of another task is refused', () => {
  const w = fresh('complex');
  assert.deepEqual(codes(w), ['unapproved']);
  delete w.tasks[1].why;
  assert.ok(W.validate(w).some((e) => e.code === 'unjustified' && /T1: say in one sentence why R1 needs this task/.test(e.msg)));
  const s = fresh(); // standard work is not asked for the sentence
  delete s.tasks[1].why;
  assert.deepEqual(codes(s), []);
  s.tasks.push({ id: 'T3', title: 'write greet() again', traces: ['R1'], depends: ['T0'], verify: { accept: 'R1.a' }, state: 'todo' });
  assert.ok(W.validate(s).some((e) => e.code === 'duplicate' && /T3 repeats T1/.test(e.msg)));
});

// Seen live (Codex, 2026-12-09, docs/evidence/2026-12-09-live-worker-user.md): a plan reviewer refused ten plans in a
// row, each corrected plan came back to the owner for its changed requirements, and only the launch budget ended it.
test('complex work: after three plans refused in a row the owner is asked, and accepts the plan, sends it back once more or says what to change', () => {
  const w = fresh('complex');
  W.approve(w, 'requirements', { by: 'ian' });
  w.planner = 'planner-1';
  const refuse = (n) => { w.tasks[2].why = `the README lacks the sentence (plan ${n})`; W.reviewPlan(w, { by: `reader-${n}`, pass: false, findings: [`not good enough (${n})`] }); };
  refuse(1); assert.equal(W.next(w).action, 'fix-plan');
  refuse(2); assert.equal(W.next(w).action, 'fix-plan');
  refuse(3);
  const n = W.next(w);
  assert.equal(n.action, 'ask-owner');
  assert.match(n.reason, /refused 3 plans in a row/);
  assert.match(n.reason, /not good enough \(3\)/, 'the owner is shown what the reviewer last said');
  assert.match(n.reason, /wk review-plan --pass --by ian/);
  assert.match(n.reason, /wk review-plan --again --by ian/);
  // Sending it back is the owner's call, not a reviewer's or a planner's.
  assert.throws(() => W.reviewPlan(w, { by: 'reader-9', again: true }), /only the owner/);
  W.reviewPlan(w, { by: 'ian', again: true });
  const back = W.next(w);
  assert.equal(back.action, 'fix-plan'); // the reviewer's findings go to the planner, and the count starts again
  assert.match(back.errors[0].msg, /not good enough \(3\)/);
  refuse(4); refuse(5); assert.equal(W.next(w).action, 'fix-plan');
  refuse(6); assert.equal(W.next(w).action, 'ask-owner');
  // The owner says what to change: the finding is theirs now, and the count starts again.
  W.reviewPlan(w, { by: 'ian', pass: false, findings: ['drop the usage example'] });
  const told = W.next(w);
  assert.equal(told.action, 'fix-plan');
  assert.match(told.errors[0].msg, /plan review by ian: drop the usage example/);
  // A plan that passes starts the count again: it is three in a row, not three ever.
  refuse(7); refuse(8);
  w.tasks[2].why = 'the README lacks the sentence (plan 9)';
  W.reviewPlan(w, { by: 'reader-9', pass: true });
  assert.equal(W.next(w).action, 'start');
  refuse(10); assert.equal(W.next(w).action, 'fix-plan');
  refuse(11); refuse(12); assert.equal(W.next(w).action, 'ask-owner');
  // The owner accepts the plan as it is written.
  W.reviewPlan(w, { by: 'ian', pass: true });
  assert.equal(W.next(w).action, 'start');
  assert.throws(() => W.reviewPlan(w, { by: 'ian', again: true }), /no refused plan/);
});

test('complex work: a reader who did not write the plan reviews it before any task starts; a rejected plan goes back to the planner', () => {
  const w = fresh('complex');
  W.approve(w, 'requirements', { by: 'ian' });
  w.planner = 'planner-1';
  assert.equal(W.next(w).action, 'review-plan');
  assert.throws(() => W.start(w, 'T0'), /no independent plan review has seen T0/);
  assert.throws(() => W.reviewPlan(w, { by: 'planner-1', pass: true }), /must not be its planner/);
  W.reviewPlan(w, { by: 'reader-1', pass: false, findings: ['T2 is not needed: R2 is met by the README as it is'] });
  const n = W.next(w);
  assert.equal(n.action, 'fix-plan'); // the finding stands until the plan changes
  assert.match(n.errors[0].msg, /plan review by reader-1: T2 is not needed/);
  w.tasks[2].why = 'R2 needs the sentence about greet(name), which the README lacks';
  assert.equal(W.next(w).action, 'review-plan'); // a changed plan is read again
  W.reviewPlan(w, { by: 'reader-2', pass: true });
  assert.equal(W.next(w).action, 'start');
  W.start(w, 'T0');
  w.tasks[2].title = 'document greet() and more'; // a task rewritten after the review is unreviewed again
  assert.deepEqual(W.unreviewed(w), ['T2']);
});

test('a planner writes only the definition: state, evidence, approval, authority and budget are not taken from its proposal', () => {
  const w = fresh();
  w.tasks[0].state = 'verified'; w.tasks[0].evidence = [{ ok: true, check: 'test -d src' }];
  const before = JSON.stringify([w.authority, w.budget, w.scope, w.approval ?? null, w.status]);
  const { notes } = W.propose(w, {
    status: 'done', approval: { by: 'ian', hash: 'x' }, authority: { owner_only: [] }, budget: { max_attempts: 99 }, scope: { protect: [] },
    tasks: [
      { id: 'T0', title: 'rewritten', verify: { run: 'true' }, traces: ['R1'] },
      { id: 'T1', title: 'write greet()', traces: ['R1'], depends: ['T0'], verify: { accept: 'R1.a' }, state: 'verified', evidence: [{ ok: true }], pin: 'x' },
      { id: 'T7', title: 'a new task', traces: ['R2'], verify: { run: 'true' }, state: 'verified' },
    ],
  }, { by: 'planner-1' });
  assert.equal(JSON.stringify([w.authority, w.budget, w.scope, w.approval ?? null, w.status]), before);
  assert.equal(w.tasks[0].title, 'create src/'); // verified work is not rewritten
  assert.match(notes.join(), /T0: not changed/);
  assert.equal(w.tasks[1].state, 'todo'); assert.equal(w.tasks[1].evidence, undefined); assert.equal(w.tasks[1].pin, undefined);
  assert.equal(w.tasks.find((t) => t.id === 'T7').state, 'todo');
  assert.equal(w.planner, 'planner-1');
});

// ---- found by the independent review of the hand-over and plan-review changes -----------------------------------------

test('a planner sends only what it changes: a requirement or ask it did not send is kept', () => {
  // Seen live (2026-12-08): told to send only what they changed, two planners in turn each sent one requirement;
  // each time the other was dropped, and the plan could never be made valid.
  const w = fresh();
  W.propose(w, { requirements: [{ id: 'R2', must: true, text: 'the README documents greet() under a heading', accept: [{ id: 'R2.a', run: 'grep -q "^## greet(name)" README.md' }] }] }, { by: 'planner-2' });
  assert.deepEqual(w.requirements.map((r) => r.id), ['R1', 'R2']);
  assert.match(w.requirements[1].text, /under a heading/);
  assert.match(w.requirements[0].accept[0].run, /greet/, 'R1 is as it was');
  W.propose(w, { asks: [{ id: 'A3', text: 'an example', covered_by: ['R3'] }], requirements: [{ id: 'R3', must: false, text: 'the README shows an example', accept: [{ id: 'R3.a', run: 'grep -q example README.md' }] }] }, { by: 'planner-3' });
  assert.deepEqual(w.asks.map((a) => a.id), ['A1', 'A2', 'A3']);
  assert.deepEqual(w.requirements.map((r) => r.id), ['R1', 'R2', 'R3']);
  assert.deepEqual(codes(w), []);
});

test('a malformed proposal is not taken, and never leaves a file that cannot be read again', () => {
  const w = fresh();
  const { notes } = W.propose(w, {
    asks: [], requirements: [], // an empty list is not "delete everything"
    tasks: [
      { id: 'T7', title: 'bad lists', traces: 5, depends: 5, needs: 7, verify: { run: 'true' } },
      { id: 'T8', title: { not: 'text' }, traces: ['R1'], verify: { run: 'true' } },
      { id: 'T9', title: 'bad check', traces: ['R1'], verify: 'true' },
      { id: 'T5', title: 'fine', traces: ['R1'], why: 'R1 also needs this', depends: ['T1'], verify: { run: 'true' } },
    ],
  }, { by: 'planner-1' });
  assert.deepEqual(w.tasks.map((t) => t.id), ['T0', 'T1', 'T2', 'T5']);
  assert.equal(w.requirements.length, 2);
  assert.equal(w.asks.length, 2);
  assert.equal(notes.filter((n) => /not taken/.test(n)).length, 3, notes.join('; '));
  assert.doesNotThrow(() => { W.validate(w); W.next(w); });
});

test('a plan review covers the requirements it was read against, and a reviewer is not the planner under another spelling', () => {
  const w = fresh('complex');
  W.approve(w, 'requirements', { by: 'ian' });
  w.planner = 'planner-3';
  for (const by of ['Planner-3', ' planner-3 ']) assert.throws(() => W.reviewPlan(w, { by, pass: true }), /must not be its planner/);
  W.reviewPlan(w, { by: 'reader-1', pass: true });
  assert.deepEqual(W.unreviewed(w), []);
  w.requirements[0].accept[0].run = 'true'; // done is redefined after the review
  W.approve(w, 'requirements', { by: 'ian' });
  assert.deepEqual(W.unreviewed(w), ['T0', 'T1', 'T2'], 'the tasks were read against other requirements');
  assert.equal(W.next(w).action, 'review-plan');
});

test('tasks built side by side never include one the plan review has not seen', () => {
  const w = fresh('complex');
  W.approve(w, 'requirements', { by: 'ian' });
  W.reviewPlan(w, { by: 'reader-1', pass: true });
  W.start(w, 'T0');
  w.tasks.push({ id: 'T5', title: 'added while T0 was being built', traces: ['R1'], why: 'R1 also needs it', verify: { run: 'true' }, state: 'todo' });
  assert.deepEqual(W.runnable(w, 3), ['T0']);
});

test('a task found not needed goes back to the plan once, unpinned; found so again, it is parked for the owner', () => {
  const dir = tempRepo();
  const w = fresh();
  w.tasks.push({ id: 'T3', title: 'polish', traces: ['R2'], depends: ['T2'], verify: { run: 'grep -q polished README.md' }, state: 'todo' });
  for (const id of ['T0', 'T1', 'T2']) { W.start(w, id); BUILD[id](dir); W.verify(w, id, { cwd: dir }); }
  const again = () => { W.start(w, 'T3'); return W.before(w, 'T3', W.runTaskCheck(w, 'T3', { cwd: dir }), { cwd: dir, served: W.servedAlready(w, 'T3', { cwd: dir }) }); };
  assert.deepEqual(again(), { met: false, unneeded: true, state: 'todo' });
  assert.equal(w.tasks[3].pin, undefined, 'its check may be rewritten: it never started');
  assert.ok(codes(w).includes('unnecessary'));
  const def = (({ state, unneeded, not_needed, ...t }) => t)(w.tasks[3]);
  W.propose(w, { tasks: [def] }); // sent again exactly as it was
  assert.ok(codes(w).includes('unnecessary'), 'unchanged, it is still not needed');
  W.propose(w, { tasks: [{ ...def, verify: { run: 'grep -q shiny README.md' } }] }); // changed, so it gets another look
  assert.ok(!codes(w).includes('unnecessary'));
  assert.equal(again().state, 'parked');
  assert.match(w.tasks[3].last_failure, /found not needed twice/);
  assert.ok(!codes(w).includes('unnecessary'), 'parked is the owner\'s, not another planning round');
});
