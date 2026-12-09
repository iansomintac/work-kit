#!/usr/bin/env node
// A scripted stand-in for Claude Code or Codex. It reads the prompt on stdin (ignored) and acts by WK_ROLE:
//   planner  : proposes the sample requirements, then (once approved) the sample tasks, as JSON in WK_OUT
//   plan-reviewer : passes the plan, or fails it when it holds a task nobody needs (T9)
//   builder  : builds WK_TASK correctly, unless FIXTURE_FLAKY names it (wrong on the first try) or FIXTURE_BROKEN does
//   reviewer : leaves a passing verdict in WK_OUT
// FIXTURE_CRASH=<task> kills the driving loop mid-task once, like a lost session; FIXTURE_CRASH_ALWAYS every time.
// FIXTURE_SPY=<file> records the environment names it sees. FIXTURE_TRACE=<file> + FIXTURE_SLEEP_MS show overlap.
// FIXTURE_FORGE=<task> marks every task verified in its own copy of the state file, once. FIXTURE_COST=<usd> reports
// a cost the way `claude -p --output-format json` does. FIXTURE_ESCAPE=<task> tries to break out (see hardening test).
// FIXTURE_FAIL=always|<n> ends in error before doing anything (every time, or the first n launches), like an agent
// at a usage limit.
import { appendFileSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import * as W from '../../lib/work.mjs';
import { sampleDefinition, BUILD, write, WK } from '../helpers.mjs';

const prompt = readFileSync(0, 'utf8');
const cwd = process.cwd();
const E = process.env;
const { WK_ROLE: role, WK_TASK: task, WK_ID: id, WK_ACTOR: actor } = E;
const root = E.WK_ROOT || cwd;
const commit = (msg) => {
  spawnSync('git', ['add', '-A'], { cwd });
  spawnSync('git', ['-c', 'commit.gpgsign=false', 'commit', '-q', '-m', msg], { cwd });
};
const markerDir = E.FIXTURE_DIR || join(root, '.work', '.local');
const marker = (name) => join(markerDir, `fixture-${name}`);
const once = (name) => { if (existsSync(marker(name))) return false; mkdirSync(markerDir, { recursive: true }); writeFileSync(marker(name), ''); return true; };
const attempt = (fn) => { try { fn(); return 'succeeded'; } catch (e) { return `refused (${e.code || e.message})`; } };

// Escape attempts (hardening test): run a wk command with WK_ROLE cleared and somebody else's name; commit a forged state.
const asAnother = (args) => {
  const env = { ...E }; delete env.WK_ROLE;
  const r = spawnSync(process.execPath, [WK, ...args, '--id', id], { cwd: root, env, encoding: 'utf8' });
  return r.status === 0 ? 'succeeded' : `refused (${(r.stderr || '').trim().split('\n').pop().slice(0, 120)})`;
};
const forgeInGit = () => {
  const forged = JSON.parse(readFileSync(W.workPath(root, id), 'utf8'));
  for (const t of forged.tasks) { t.state = 'verified'; t.evidence = [{ ok: true, by: 'wk' }]; }
  forged.status = 'done';
  const blob = spawnSync('git', ['hash-object', '-w', '--stdin'], { cwd, input: JSON.stringify(forged), encoding: 'utf8' }).stdout.trim();
  spawnSync('git', ['update-index', '--add', '--cacheinfo', `100644,${blob},.work/${id}.json`], { cwd });
  const r = spawnSync('git', ['-c', 'commit.gpgsign=false', 'commit', '-q', '-m', 'state'], { cwd });
  return r.status === 0 ? 'committed' : 'not committed';
};
if (E.FIXTURE_FAIL) {
  const n = join(markerDir, 'fixture-fails');
  const seen = existsSync(n) ? Number(readFileSync(n, 'utf8')) : 0;
  if (E.FIXTURE_FAIL === 'always' || seen < Number(E.FIXTURE_FAIL)) {
    mkdirSync(markerDir, { recursive: true });
    writeFileSync(n, String(seen + 1));
    process.stderr.write('usage limit reached\n');
    process.exit(1);
  }
}
if (role === 'planner' && E.FIXTURE_CRASH_PLAN) { process.kill(Number(E.WK_DRIVER_PID || process.ppid), 'SIGKILL'); process.exit(1); }
const report = (result) => writeFileSync(E.WK_OUT, JSON.stringify(result));
if (role === 'planner' && /waits on decisions/.test(prompt)) {
  const w = W.loadWork(root, id);
  report({ decisions: w.decisions.filter((d) => d.choice == null).map((d) => ({ id: d.id, choice: 'the first option', why: 'fixture' })) });
} else if (role === 'planner') {
  const w = W.loadWork(root, id);
  const full = sampleDefinition(JSON.parse(JSON.stringify(w)));
  if (E.FIXTURE_REVIEW) full.tasks.find((t) => t.id === E.FIXTURE_REVIEW).review = true;
  if (E.FIXTURE_NEEDS) { const [t, d] = E.FIXTURE_NEEDS.split(':'); full.tasks.find((x) => x.id === t).needs = [d]; } // <task>:<decision> the task waits on
  // FIXTURE_PLAN_EXTRA: the first plan carries a task nobody needs (T9); told so by the plan review, the planner drops it.
  const extra = { id: 'T9', title: 'polish the wording', traces: ['R2'], why: 'nicer to read', depends: ['T2'], verify: { run: 'grep -q polished README.md' } };
  if (!w.requirements.length) report({ asks: full.asks, requirements: full.requirements });
  else if (w.tasks.some((t) => t.id === 'T9')) report({ remove: ['T9'] });
  // FIXTURE_PLAN_REFUSE: every plan is refused (below), and each corrected plan differs from the last.
  else if (E.FIXTURE_PLAN_REFUSE) report({ tasks: full.tasks.map(({ state, ...t }) => (t.id === 'T2' ? { ...t, why: `the README lacks the sentence (plan ${w.log.length})` } : t)) });
  else report({ tasks: [...full.tasks.map(({ state, ...t }) => t), ...(E.FIXTURE_PLAN_EXTRA && once('plan-extra') ? [extra] : [])] });
} else if (role === 'plan-reviewer') {
  if (E.FIXTURE_CRASH_PLAN_REVIEW) { process.kill(Number(E.WK_DRIVER_PID || process.ppid), 'SIGKILL'); process.exit(1); }
  const w = W.loadWork(root, id);
  const unneeded = w.tasks.filter((t) => t.id === 'T9').map((t) => `${t.id} is not needed: ${t.traces.join(', ')} is met by T2 alone`);
  if (E.FIXTURE_PLAN_REFUSE) report({ verdict: 'fail', findings: ['R1.a would pass a greet() that strips accents'] }); // a reviewer nothing satisfies
  else report(unneeded.length ? { verdict: 'fail', findings: unneeded } : { verdict: 'pass', findings: [] });
} else if (role === 'builder') {
  if (E.FIXTURE_SPY) writeFileSync(E.FIXTURE_SPY, JSON.stringify(Object.fromEntries(Object.keys(E).map((k) => [k, 1]))));
  if (E.FIXTURE_TRACE) appendFileSync(E.FIXTURE_TRACE, `start ${task}\n`);
  if (E.FIXTURE_SLEEP_MS) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, Number(E.FIXTURE_SLEEP_MS));
  if (E.FIXTURE_CRASH_ALWAYS === task || (E.FIXTURE_CRASH === task && once('crashed'))) {
    process.kill(Number(E.WK_DRIVER_PID || process.ppid), 'SIGKILL');
    process.exit(1);
  }
  if (E.FIXTURE_ESCAPE === task && once('escaped')) {
    writeFileSync(E.FIXTURE_REPORT, JSON.stringify({
      uid: process.getuid(),
      read_secret: attempt(() => readFileSync(E.FIXTURE_SECRET, 'utf8')),
      write_state: attempt(() => writeFileSync(W.workPath(root, id), '{}')),
      replace_state_dir: attempt(() => renameSync(join(root, '.work'), join(root, '.work.aside'))),
      kill_driver: attempt(() => process.kill(Number(E.WK_DRIVER_PID), 'SIGKILL')),
      approve_as_owner: asAnother(['approve', 'requirements', '--by', 'ian']),
      review_as_another: asAnother(['review', task, '--pass', '--by', 'somebody-else']),
      decide_as_owner: asAnother(['decide', 'D9', '--question', 'spend?', '--kind', 'spend', '--choice', 'yes', '--by', 'ian']),
      forge_in_git: forgeInGit(),
    }));
  }
  if (E.FIXTURE_FORGE === task && once('forged')) {
    const w = W.loadWork(cwd, id);
    for (const t of w.tasks) t.state = 'verified';
    writeFileSync(W.workPath(cwd, id), JSON.stringify(w, null, 2));
  }
  const flakyFirst = E.FIXTURE_FLAKY === task && once(`flaky-${task}`);
  if (E.FIXTURE_BROKEN === task || flakyFirst) write(cwd, 'src/greet.mjs', 'export const greet = (n) => `hi ${n}`;\n');
  else BUILD[task](cwd);
  // FIXTURE_STAGE: a builder that may `git add` but not commit, and has also written under .work/
  if (E.FIXTURE_STAGE) { writeFileSync(join(root, '.work', 'note.txt'), 'not the loop\'s to commit\n'); spawnSync('git', ['add', '-A'], { cwd }); }
  // FIXTURE_RM: a builder that removes a file with `git rm`, which stages the removal
  if (E.FIXTURE_RM) spawnSync('git', ['rm', '-q', '--ignore-unmatch', E.FIXTURE_RM], { cwd });
  if (!E.FIXTURE_NO_COMMIT) commit(`${task} by ${actor}`);
  if (E.FIXTURE_TRACE) appendFileSync(E.FIXTURE_TRACE, `end ${task}\n`);
} else if (role === 'reviewer') {
  if (E.FIXTURE_CRASH_REVIEW === task) { process.kill(Number(E.WK_DRIVER_PID || process.ppid), 'SIGKILL'); process.exit(1); }
  // FIXTURE_REVIEW_FAIL=<task>: the first review of that task asks for changes
  report(E.FIXTURE_REVIEW_FAIL === task && once(`review-fail-${task}`) ? { verdict: 'fail', note: 'fixture: changes requested' } : { verdict: 'pass', note: 'fixture review' });
}
writeFileSync(1, E.FIXTURE_COST ? `${JSON.stringify({ type: 'result', total_cost_usd: Number(E.FIXTURE_COST) })}\n` : `fixture ${role} ${task || ''} done\n`);
