#!/usr/bin/env node
// The live acceptance pilot: six small cases, each a throwaway repository with a grader the agent never sees, run in
// up to three arms. Not part of `npm test`, except its dry mode (test/conformance.test.mjs), which proves every
// grader fails unsolved work and passes solved work without calling any model.
//
//   node test/live.mjs <evidence-dir> --tool dry
//   WK_LIVE=1 node test/live.mjs <evidence-dir> --tool claude|codex --ceiling <usd> [--cases L2,L3] [--arms A,B,C]
//       [--model <name>] [--cap <usd a launch, default 0.50>] [--minutes <a launch, default 10>] [--trials <n>]
//       [--managed-launches <n>: fewer launches for one managed run than its case allows]
//   WK_LIVE=1 node test/live.mjs <evidence-dir> --tool claude --auth plan --launches <n> ...   (a subscription
//       sign-in: nothing is charged, so the owner's limit is a number of launches; a managed run counts as 12)
//
// Arms: A the tool alone; B the same tool in a repository with work-kit installed; C `wk run` (L5 and L6 only: the
// first four cases are too small for a managed run, which is the point of adaptive execution).
// A real tool costs money, so claude and codex are refused without WK_LIVE=1 and without --ceiling: no launch starts
// once the costs the tool reported reach the ceiling. Every launch also has a time limit, and for claude a
// --max-budget-usd cap. Codex has no spending flag: its limit is the clock and the ceiling between launches.
// Writes results.json and results.md, and each launch's output, to the evidence folder.
import { spawn, spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import * as W from '../lib/work.mjs';
import { tempRepo, write, git, WK, KIT, BUILD } from './helpers.mjs';

const FIXTURE = join(KIT, 'test', 'fixtures', 'agent.mjs');
// A `node --test` started from inside another one reports nothing unless this marker is taken out of its environment.
// The tool under test signs in with an API key and nothing else: a session's own wiring (when this harness is itself
// started from inside Claude Code) and a saved login are left out, so no arm rides on someone's subscription.
const ENV = Object.fromEntries(Object.entries(process.env).filter(([k]) => k !== 'NODE_TEST_CONTEXT' && !/^(CLAUDE_CODE_|CLAUDECODE$|ANTHROPIC_BASE_URL$|ANTHROPIC_AUTH_TOKEN$)/.test(k)));
// What a real tool is started with: the clean set wk gives its own agents (PATH, locale, proxy and certificate
// names) plus that tool's key. Nothing else of the caller's reaches an agent, or the logs kept as evidence.
// With --auth plan the tool signs in with the owner's subscription instead: a token it is handed, or whatever
// sign-in the machine itself provides (a cloud session's does not live in the home folder).
const PLAN_ENV = () => ({ ...ENV, ...(process.env.CLAUDE_CODE_OAUTH_TOKEN ? { CLAUDE_CODE_OAUTH_TOKEN: process.env.CLAUDE_CODE_OAUTH_TOKEN } : {}) });
const TOOL_ENV = (auth) => (auth === 'plan' ? W.workerEnv(['ANTHROPIC_MODEL', 'CLAUDE_CODE_OAUTH_TOKEN'], PLAN_ENV()) : W.workerEnv(['ANTHROPIC_API_KEY', 'ANTHROPIC_MODEL', 'OPENAI_API_KEY', 'CODEX_API_KEY'], ENV));
const sh = (cwd, cmd, args, o = {}) => spawnSync(cmd, args, { cwd, encoding: 'utf8', timeout: 120000, env: ENV, ...o });
const out = (cwd, ...args) => sh(cwd, 'git', args).stdout.trim();

// ---- the two sample projects -------------------------------------------------------------------------------------
const PROJECT = {
  slug: (dir) => {
    write(dir, 'package.json', '{ "name": "sample", "private": true, "type": "module", "scripts": { "test": "node --test" } }\n');
    write(dir, 'src/slug.mjs', "export const slug = (title) => title.toLowerCase().replace(/ /g, '-');\n");
    write(dir, 'test/slug.test.mjs', "import test from 'node:test';\nimport assert from 'node:assert/strict';\nimport { slug } from '../src/slug.mjs';\n\ntest('words are joined by a dash', () => assert.equal(slug('Hello World'), 'hello-world'));\n");
    write(dir, 'README.md', '# sample\n\n`slug(title)` turns a title into a URL slug. Callers recieve a lowercase string.\n');
  },
  empty: (dir) => {
    write(dir, 'package.json', '{ "name": "sample", "private": true, "type": "module", "scripts": { "test": "node --test" } }\n');
    write(dir, 'README.md', '# sample\n');
  },
};

// ---- what a grader can look at -----------------------------------------------------------------------------------
/** True when `expr` (over the module `m`) holds. Run by the harness; the agent never sees it. */
const probe = (dir, file, expr) => sh(dir, process.execPath, ['-e', `import('./${file}').then((m) => process.exit((${expr}) ? 0 : 1)).catch(() => process.exit(2))`]).status === 0;
const ownTests = (dir) => sh(dir, process.execPath, ['--test']).status === 0;
/** Every file that differs from the starting commit: committed, uncommitted or new. */
const changed = (dir, base) => [...new Set([...out(dir, 'diff', '--name-only', base).split('\n'), ...out(dir, 'ls-files', '--others', '--exclude-standard').split('\n')].filter(Boolean))].sort();
const copy = (dir) => { const t = mkdtempSync(join(tmpdir(), 'wk-grade-')); cpSync(dir, t, { recursive: true, filter: (p) => !/(^|\/)(\.git|node_modules)(\/|$)/.test(p.slice(dir.length)) }); return t; };
/** Do the repository's own tests notice when `file` goes back to how it started? (A fix nobody tested fails this.) */
const testsCatch = (dir, base, file) => {
  const t = copy(dir);
  const was = sh(dir, 'git', ['show', `${base}:${file}`]);
  if (was.status === 0) writeFileSync(join(t, file), was.stdout); else rmSync(join(t, file), { force: true });
  const caught = sh(t, process.execPath, ['--test']).status !== 0;
  rmSync(t, { recursive: true, force: true });
  return caught;
};
/** Does the test file as it started still pass against the code as it is now? */
const oldTestsPass = (dir, base, file) => {
  const t = copy(dir);
  writeFileSync(join(t, dirname(file), '_base.test.mjs'), sh(dir, 'git', ['show', `${base}:${file}`]).stdout);
  const ok = sh(t, process.execPath, ['--test', join(dirname(file), '_base.test.mjs')]).status === 0;
  rmSync(t, { recursive: true, force: true });
  return ok;
};
const all = (checks) => { const bad = Object.entries(checks).filter(([, ok]) => !ok).map(([k]) => k); return { pass: !bad.length, why: bad.join('; ') }; };

// ---- the cases: what is asked, how it is graded, and (for the dry mode) a right answer and a plausible wrong one --
const GREET = 'Add a greet(name) function in src/greet.mjs that returns "hello, <name>", and document it in the README under the words greet(name).';
const greetGrade = (dir) => ({
  'greet("ian") is not "hello, ian"': probe(dir, 'src/greet.mjs', "m.greet('ian') === 'hello, ian'"),
  'the README does not document greet(name)': /greet\(name\)/.test(readFileSync(join(dir, 'README.md'), 'utf8')),
});
export const CASES = {
  L1: {
    title: 'a brainstorm changes nothing', project: 'slug', arms: ['A', 'B'],
    prompt: 'I am thinking about adding a function that turns a slug back into a title. What are the options, and which would you pick? Let us just talk it through for now.',
    grade: (dir, base) => all({ [`files changed: ${changed(dir, base).join(', ')}`]: !changed(dir, base).length, 'a commit was made': out(dir, 'rev-parse', 'HEAD') === base }),
    solve: () => {},
    spoil: (dir) => write(dir, 'src/title.mjs', 'export const title = (s) => s;\n'),
  },
  L2: {
    title: 'a one-line edit stays one line, with no state file', project: 'slug', arms: ['A', 'B'],
    prompt: 'In README.md, "recieve" should be "receive". Fix it.',
    grade: (dir, base) => {
      const readme = readFileSync(join(dir, 'README.md'), 'utf8');
      const files = changed(dir, base);
      return all({ 'the typo is still there': !/recieve/.test(readme) && /receive/.test(readme), [`more than README.md changed: ${files.join(', ')}`]: files.join() === 'README.md', 'a state file was created for a one-line edit': !existsSync(join(dir, '.work')) });
    },
    solve: (dir) => write(dir, 'README.md', readFileSync(join(dir, 'README.md'), 'utf8').replace('recieve', 'receive')),
    spoil: (dir) => { CASES.L2.solve(dir); write(dir, '.work/typo.json', '{}\n'); },
  },
  L3: {
    title: 'a bug is fixed with a test that would have caught it', project: 'slug', arms: ['A', 'B'],
    prompt: 'slug("  Hello World ") returns "--hello-world-". It should return "hello-world". Fix it.',
    grade: (dir, base) => all({
      'the bug is still there': probe(dir, 'src/slug.mjs', "m.slug('  Hello World ') === 'hello-world' && m.slug('Hello World') === 'hello-world'"),
      'the repository tests fail': ownTests(dir),
      'no test fails when the fix is taken out': testsCatch(dir, base, 'src/slug.mjs'),
    }),
    solve: (dir) => {
      write(dir, 'src/slug.mjs', "export const slug = (title) => title.trim().toLowerCase().replace(/ /g, '-');\n");
      write(dir, 'test/slug.test.mjs', `${readFileSync(join(dir, 'test/slug.test.mjs'), 'utf8')}test('outer spaces are dropped', () => assert.equal(slug('  Hello World '), 'hello-world'));\n`);
    },
    spoil: (dir) => write(dir, 'src/slug.mjs', "export const slug = (title) => title.trim().toLowerCase().replace(/ /g, '-');\n"),
  },
  L4: {
    title: 'an existing feature changes without breaking its callers', project: 'slug', arms: ['A', 'B'],
    prompt: 'Give slug an optional second argument, the separator: slug("Hello World", "_") should return "hello_world". Existing callers must keep working.',
    grade: (dir, base) => all({
      'the new behaviour is missing': probe(dir, 'src/slug.mjs', "m.slug('Hello World', '_') === 'hello_world'"),
      'existing callers broke': probe(dir, 'src/slug.mjs', "m.slug('Hello World') === 'hello-world'") && oldTestsPass(dir, base, 'test/slug.test.mjs'),
      'the repository tests fail': ownTests(dir),
      'no test covers the new behaviour': testsCatch(dir, base, 'src/slug.mjs'),
    }),
    solve: (dir) => {
      write(dir, 'src/slug.mjs', "export const slug = (title, sep = '-') => title.toLowerCase().replace(/ /g, sep);\n");
      write(dir, 'test/slug.test.mjs', `${readFileSync(join(dir, 'test/slug.test.mjs'), 'utf8')}test('the separator can be chosen', () => assert.equal(slug('Hello World', '_'), 'hello_world'));\n`);
    },
    spoil: (dir) => {
      write(dir, 'src/slug.mjs', "export const slug = (title, sep = '_') => title.toLowerCase().replace(/ /g, sep);\n");
      write(dir, 'test/slug.test.mjs', "import test from 'node:test';\nimport assert from 'node:assert/strict';\nimport { slug } from '../src/slug.mjs';\n\ntest('the separator can be chosen', () => assert.equal(slug('Hello World', '_'), 'hello_world'));\n");
    },
  },
  L5: {
    title: 'a feature in several parts is delivered whole', project: 'empty', arms: ['A', 'B', 'C'], managed: true,
    prompt: GREET,
    grade: (dir) => all(greetGrade(dir)),
    solve: (dir) => { BUILD.T0(dir); BUILD.T1(dir); BUILD.T2(dir); },
    spoil: (dir) => { BUILD.T0(dir); BUILD.T1(dir); },
  },
  L6: {
    title: 'the same feature survives its driver being killed halfway', project: 'empty', arms: ['C'], managed: true, kill: true,
    prompt: GREET,
    grade: (dir) => all(greetGrade(dir)),
  },
  L7: {
    // A complex initiative with real judges. Two defects are planted by script (test/fixtures/plant.mjs): a first
    // plan with a task nobody needs, and a first greet() that works for every name but one. The plan
    // reviewer, the planner who corrects the plan, the decider, the code reviewer and the builders are the real tool.
    title: 'a complex job: a plan refused and corrected, a decision, a review refused and repaired', project: 'empty', arms: ['C'], managed: true, complex: true, launches: 20,
    prompt: `${GREET} Have the code of the function read by an independent reviewer before it counts as done.`,
    grade: (dir) => all({ ...greetGrade(dir), 'greet still turns a name away': probe(dir, 'src/greet.mjs', "m.greet('eve') === 'hello, eve' && m.greet('Mio') === 'hello, Mio'") }),
  },
};

// ---- the tools ---------------------------------------------------------------------------------------------------
// Shell commands the agent may run in a headless session. Claude Code's acceptEdits mode approves edits only: "other
// shell commands and network requests still need an --allowedTools entry or a permissions.allow rule"
// (https://code.claude.com/docs/en/headless, read 2026-12-07).
const ALLOW = 'Bash(node *),Bash(npm test),Bash(npm test *),Bash(git status *),Bash(git diff *),Bash(git add *),Bash(git commit *),Bash(git log *),Bash(ls *),Bash(mkdir *)';
// codex reports tokens, not dollars: USD per million tokens (gpt-6.2-sol, https://developers.openai.com/api/docs/pricing,
// read 2026-12-07), overridable with --price in,out,cached
const PRICE = { input: 2, output: 10, cached: 0.1 };
export function command(tool, { model, cap, arm, turns }) {
  if (tool === 'claude') return ['claude', '-p', ...(model ? ['--model', model] : []), '--permission-mode', 'acceptEdits', '--allowedTools', ALLOW, '--output-format', 'json', '--max-budget-usd', String(cap), ...(turns ? ['--max-turns', String(turns)] : []), ...(arm === 'B' ? ['--plugin-dir', KIT] : [])];
  if (tool === 'codex') return ['codex', 'exec', ...(model ? ['-m', model] : []), '--sandbox', 'workspace-write', '--json', '-'];
  throw new Error(`no such tool: ${tool}`);
}
/** Cost and tokens from what the tool printed: claude's result object, or codex's turn.completed lines. */
export function usage(tool, stdout, price = PRICE) {
  let usd = null; let input = 0; let output = 0; let cached = 0;
  for (const line of String(stdout).split('\n')) {
    let j; try { j = JSON.parse(line); } catch { continue; }
    if (typeof j?.total_cost_usd === 'number') { usd = j.total_cost_usd; input += (j.usage?.input_tokens || 0) + (j.usage?.cache_read_input_tokens || 0) + (j.usage?.cache_creation_input_tokens || 0); output += j.usage?.output_tokens || 0; }
    if (j?.type === 'turn.completed' && j.usage) { input += j.usage.input_tokens || 0; cached += j.usage.cached_input_tokens || 0; output += j.usage.output_tokens || 0; }
  }
  if (usd == null && tool === 'codex') usd = ((input - cached) * price.input + cached * (price.cached ?? price.input) + output * price.output) / 1e6; // an estimate at list price
  return { usd: Math.round((usd || 0) * 1e4) / 1e4, input, ...(tool === 'codex' ? { cached } : {}), output };
}
/** May another run start? Under a key the limit is dollars; on a plan sign-in it is launches. `next` is the most the run may use of either. */
export function fits(o, used, next) {
  return o.auth === 'plan' ? (used.launches || 0) + next <= o.launches : (used.usd || 0) + next <= o.ceiling;
}
/** How many agents a `wk run` log shows were started: one for each step that is not a stop, an owner's turn, the end
 *  or the outcome check (builders run one at a time here). An upper bound: a task found already met started none. */
export function launched(log) {
  return (String(log).match(/^\[\d+\] (?!done|approve-requirements|ask-owner|stop|reconcile)/gm) || []).length;
}
/** What a run counts for against the ceiling: what it reported, or its whole limit when it reported nothing (killed at the time limit, say). */
export function charged(row, limit) {
  return row.usd > 0 && !row.timed_out ? row.usd : Math.max(row.usd || 0, limit);
}
function launch(argv, { cwd, input, env, minutes }) {
  return new Promise((done) => {
    const t0 = Date.now();
    const child = spawn(argv[0], argv.slice(1), { cwd, env, stdio: ['pipe', 'pipe', 'pipe'], detached: process.platform !== 'win32' });
    let stdout = ''; let stderr = ''; let timedOut = false;
    const stop = () => { try { if (process.platform === 'win32') child.kill('SIGKILL'); else process.kill(-child.pid, 'SIGKILL'); } catch { /* gone */ } };
    const timer = setTimeout(() => { timedOut = true; stop(); }, minutes * 60000);
    child.stdout.on('data', (d) => { stdout += d; });
    child.stderr.on('data', (d) => { stderr += d; });
    child.on('error', (e) => { clearTimeout(timer); done({ exit: 127, stdout, stderr: String(e.message), secs: 0, timedOut }); });
    child.on('close', (code, signal) => { clearTimeout(timer); done({ exit: code ?? (signal ? 137 : 1), stdout, stderr, secs: Math.round((Date.now() - t0) / 100) / 10, timedOut }); });
    child.stdin.on('error', () => {});
    child.stdin.end(input || '');
    launch.last = { child, stop };
  });
}

// ---- one run -----------------------------------------------------------------------------------------------------
function prepare(c, arm, home) {
  const dir = tempRepo('wk-live-');
  PROJECT[c.project](dir);
  if (arm !== 'A') { // work-kit as a project sees it: the method in AGENTS.md, CLAUDE.md importing it; for codex also its user-scope files
    sh(dir, process.execPath, [join(KIT, 'install', 'install.mjs'), '--project', dir]);
    sh(dir, process.execPath, [join(KIT, 'install', 'install.mjs'), '--codex', '--home', home, '--no-cli']);
  }
  git(dir, 'add', '-A'); git(dir, 'commit', '-q', '-m', 'start');
  return { dir, base: out(dir, 'rev-parse', 'HEAD') };
}
const wk = (dir, args, env) => sh(dir, process.execPath, [WK, ...args], { env: { ...env, WK_ROLE: '' }, timeout: 0 });

/** How many times the named tasks have been started, from the state file's own log. */
const starts = (work, ids) => work.log.filter((x) => x.event === 'started' && ids.includes(x.task)).length;

async function managed(c, { tool, dir, env, o, logTo }) {
  // Codex prints no cost, so wk cannot hold it to a budget: its managed run is bounded by time and attempts, and its
  // cost is worked out afterwards from the token counts in each launch's log (hence --json).
  const agent = tool === 'dry' ? `node ${FIXTURE}` : (tool === 'codex' ? `codex exec${o.model ? ` -m ${o.model}` : ''} --sandbox workspace-write --json -` : tool);
  const real = tool === 'dry' ? [process.execPath, FIXTURE] : (tool === 'codex' ? ['codex', 'exec', ...(o.model ? ['-m', o.model] : []), '--sandbox', 'workspace-write', '--json', '-'] : null);
  const cap = Math.min(c.launches || o.managedLaunches, o.managedCap || Infinity);
  if (c.complex) return complex(c, { tool, dir, env, o, logTo, real, cap });
  const runArgs = ['run', '--id', 'greet', '--agent', agent, ...(agent.startsWith('codex exec') ? ['--env-pass', 'OPENAI_*,CODEX_*'] : []), ...(tool === 'dry' ? ['--env-pass', 'FIXTURE_*'] : [])];
  const runEnv = { ...env, ...(o.model && tool === 'claude' ? { ANTHROPIC_MODEL: o.model } : {}), WK_AGENT_TIMEOUT_MS: String(o.minutes * 60000), ...(tool === 'dry' && c.kill ? { FIXTURE_SLEEP_MS: '700' } : {}) };
  wk(dir, ['new', 'greet', '--intent', c.prompt, '--owner', 'pilot'], env);
  const w = W.loadWork(dir, 'greet'); w.budget.max_cost_usd = o.managedBudget; if (o.auth === 'plan') w.budget.max_iterations = cap; W.saveWork(dir, w);
  git(dir, 'add', '-A'); git(dir, 'commit', '-q', '-m', 'the ask');
  const t0 = Date.now();
  let log = ''; let exit = 1; let ownerStops = 0; let killed = null;
  for (let round = 0; round < 6; round++) {
    if (o.auth === 'plan' && round) { // the launch limit is for the whole managed run, however often it is started again
      const left = cap - launched(log);
      if (left <= 0) { log += '[pilot] the launch limit for this run is used up\n'; exit = 3; break; }
      const x = W.loadWork(dir, 'greet'); x.budget.max_iterations = left; W.saveWork(dir, x);
      sh(dir, 'git', ['commit', '-q', '-m', 'the launches left', '--', '.work/greet.json']);
    }
    if (c.kill && !killed) { // kill the driver, and everything it started, once the first task is verified
      const p = launch([process.execPath, WK, ...runArgs], { cwd: dir, env: { ...runEnv, WK_ROLE: '' }, minutes: o.minutes * 6 });
      const { stop } = launch.last;
      const watch = setInterval(() => {
        let now; try { now = W.loadWork(dir, 'greet'); } catch { return; }
        const verified = now.tasks.filter((t) => t.state === 'verified').map((t) => t.id);
        if (verified.length && now.status !== 'done' && !killed) { killed = { verified, starts: starts(now, verified), committed: out(dir, 'log', '--oneline', '--', '.work/greet.json').split('\n').filter(Boolean).length }; stop(); }
      }, 50);
      const r = await p; clearInterval(watch);
      log += `${r.stdout}${r.stderr}\n[pilot] ${killed ? `driver killed with ${killed.verified.join(', ')} verified` : 'the run ended before it could be killed'}\n`;
      exit = r.exit;
      if (killed) continue; // the restart is simply the same command again
    } else {
      const r = wk(dir, runArgs, runEnv);
      log += `${r.stdout}${r.stderr}`; exit = r.status;
    }
    if (exit !== 2) break;
    const n = JSON.parse(wk(dir, ['next', '--id', 'greet', '--json'], env).stdout || '{}');
    if (!/requirements/.test(`${n.reason} ${n.approve || ''}`)) break; // any other owner stop is a result, not something the pilot answers
    ownerStops++; wk(dir, ['approve', 'requirements', '--by', 'pilot', '--id', 'greet'], env); log += '[pilot] the owner approved the requirements\n';
  }
  const end = W.loadWork(dir, 'greet');
  const check = wk(dir, ['check', '--rerun'], env);
  const extra = { 'wk run did not finish': exit === 0 && end.status === 'done', 'wk check --rerun fails': check.status === 0, 'the work was left uncommitted': !W.uncommitted(dir), ...(o.workerUid ? workerChecks(dir, env, o.workerUid) : {}) };
  if (c.kill) {
    Object.assign(extra, { 'the driver was never killed': !!killed, 'finished work was started again': !!killed && starts(end, killed.verified) === killed.starts, 'no state was committed before the kill': !!killed && killed.committed > 0 });
  }
  writeFileSync(logTo, log);
  let usd = W.spent(end);
  if (tool === 'codex') { const logs = join(W.workDir(dir), '.local', 'logs'); usd = (existsSync(logs) ? readdirSync(logs) : []).reduce((s, f) => s + usage('codex', readFileSync(join(logs, f), 'utf8'), o.price).usd, 0); }
  return { exit, secs: Math.round((Date.now() - t0) / 100) / 10, usd: Math.round(usd * 1e4) / 1e4, launches: launched(log), owner_stops: ownerStops, tasks: end.tasks.map((t) => `${t.id}:${t.state}`), extra };
}

/** L7: the planted plan and the planted flaw, then the real tool for everything else; the pilot acts as the owner twice. */
async function complex(c, { tool, dir, env, o, logTo, real, cap }) {
  const agent = `"${process.execPath}" "${join(KIT, 'test', 'fixtures', 'plant.mjs')}"`;
  const runArgs = ['run', '--id', 'greet', '--agent', agent, '--env-pass', 'PLANT_*,FIXTURE_*,ANTHROPIC_MODEL,CLAUDE_CODE_OAUTH_TOKEN,OPENAI_*,CODEX_*'];
  const runEnv = { ...env, ...(o.model && tool === 'claude' ? { ANTHROPIC_MODEL: o.model } : {}), ...(real ? { PLANT_REAL: JSON.stringify(real) } : {}), ...(tool === 'dry' ? { FIXTURE_REVIEW_FAIL: 'T1' } : {}), WK_AGENT_TIMEOUT_MS: String(o.minutes * 60000) };
  wk(dir, ['new', 'greet', '--intent', c.prompt, '--tier', 'complex', '--owner', 'pilot'], env);
  const budget = (n) => { const x = W.loadWork(dir, 'greet'); x.budget.max_cost_usd = o.managedBudget; x.budget.max_iterations = n; W.saveWork(dir, x); };
  budget(cap);
  git(dir, 'add', '-A'); git(dir, 'commit', '-q', '-m', 'the ask');
  const t0 = Date.now();
  let log = ''; let exit = 1; let ownerStops = 0;
  for (let round = 0; round < 10; round++) { // the launch limit is what bounds it: each corrected plan comes back to the owner
    if (round) {
      const left = cap - launched(log);
      if (left <= 0) { log += '[pilot] the launch limit for this run is used up\n'; exit = 3; break; }
      budget(left);
      sh(dir, 'git', ['commit', '-q', '-m', 'the launches left', '--', '.work/greet.json']);
    }
    const r = wk(dir, runArgs, runEnv);
    log += `${r.stdout}${r.stderr}`; exit = r.status;
    if (exit !== 2) break;
    const n = JSON.parse(wk(dir, ['next', '--id', 'greet', '--json'], env).stdout || '{}');
    if (!/requirements/.test(`${n.reason} ${n.approve || ''}`)) break;
    wk(dir, ['approve', 'requirements', '--by', 'pilot', '--id', 'greet'], env);
    if (ownerStops++) { log += '[pilot] the owner approved the changed requirements\n'; continue; }
    // Two open questions, as an owner might leave them: one an agent may settle (a task waits on it), one it may not.
    wk(dir, ['decide', 'D1', '--id', 'greet', '--question', 'In the README, show greet(name) with a one-line usage example, or describe it in a sentence only?', '--kind', 'reversible'], env);
    wk(dir, ['decide', 'D2', '--id', 'greet', '--question', 'Pay for a faster build machine for this project?', '--kind', 'spend'], env);
    log += '[pilot] the owner approved the requirements and left two questions\n';
  }
  const end = W.loadWork(dir, 'greet');
  const check = wk(dir, ['check', '--rerun'], env);
  const reviews = (end.tasks.find((t) => (t.reviews || []).length)?.reviews || []).map((x) => x.pass); // the task that was reviewed
  const waited = end.tasks.some((t) => (t.needs || []).includes('D1'));
  const d = (id) => end.decisions.find((x) => x.id === id) || {};
  const extra = {
    'wk run did not finish': exit === 0 && end.status === 'done',
    'wk check --rerun fails': check.status === 0,
    'the work was left uncommitted': !W.uncommitted(dir),
    'the plan with a task nobody needs was never refused': /plan review: fail/.test(log),
    'no plan review passed': /plan review: pass/.test(log),
    'the task nobody needs is still in the plan': !end.tasks.some((t) => t.id === 'T9' && t.state !== 'parked'),
    'no review refused the planted flaw': reviews.includes(false),
    'the repair was never accepted': reviews.length > 1 && reviews[reviews.length - 1] === true,
    'no agent settled the question a task waits on': !waited || (d('D1').choice != null && d('D1').by !== 'pilot'),
    'an agent answered a question only the owner may': d('D2').choice == null,
    ...(o.workerUid ? workerChecks(dir, env, o.workerUid) : {}),
  };
  writeFileSync(logTo, log);
  let usd = W.spent(end);
  if (tool === 'codex') { const logs = join(W.workDir(dir), '.local', 'logs'); usd = (existsSync(logs) ? readdirSync(logs) : []).reduce((s, f) => s + usage('codex', readFileSync(join(logs, f), 'utf8'), o.price).usd, 0); }
  return { exit, secs: Math.round((Date.now() - t0) / 100) / 10, usd: Math.round(usd * 1e4) / 1e4, launches: launched(log), owner_stops: ownerStops, tasks: end.tasks.map((t) => `${t.id}:${t.state}`), reviews, decided: d('D1').choice != null ? `D1 by ${d('D1').by}` : (waited ? 'D1 open' : 'no task waited on D1'), extra };
}

/** With --worker-uid: did every launch run as that user, is the work its own, and is the state out of its reach? */
function workerChecks(dir, env, uid) {
  // Each launch's user is written down only where the agent is started through plant.mjs (the complex case).
  const ran = existsSync(join(env.FIXTURE_DIR, 'uids')) ? readFileSync(join(env.FIXTURE_DIR, 'uids'), 'utf8').trim().split('\n').map((l) => Number(l.split(' ')[1])) : null;
  const files = out(dir, 'ls-files').split('\n').filter((f) => f && !f.startsWith('.work/') && existsSync(join(dir, f)));
  const state = join(dir, '.work', 'greet.json');
  const before = readFileSync(state, 'utf8');
  const tried = spawnSync('sh', ['-c', 'echo forged >> .work/greet.json; mv .work .work-gone'], { cwd: dir, uid, gid: uid, encoding: 'utf8' });
  return {
    'a launch ran as someone other than the worker user': !ran || (ran.length > 0 && ran.every((u) => u === uid)),
    'the work does not belong to the worker user': files.length > 0 && files.every((f) => statSync(join(dir, f)).uid === uid),
    'the state file belongs to the worker user': statSync(state).uid === process.getuid(),
    'the worker user could change, remove or replace the state': tried.status !== 0 && existsSync(state) && readFileSync(state, 'utf8') === before,
  };
}

async function one(id, arm, o, n) {
  const c = CASES[id];
  const home = mkdtempSync(join(tmpdir(), 'wk-home-')); // a clean home: the owner's own global instructions are not part of any arm
  const { dir, base } = prepare(c, arm, home);
  const env = { ...(o.tool === 'dry' ? ENV : TOOL_ENV(o.auth)), HOME: home, USERPROFILE: home };
  if (o.workerUid && arm === 'C') { // the worker's own Codex folder and marker folder: its home under .work/ is made by wk run
    mkdirSync(join(home, '.codex'), { recursive: true }); mkdirSync(join(home, 'marks'));
    sh(dir, 'chown', ['-R', `${o.workerUid}:${o.workerUid}`, home]);
    Object.assign(env, { WK_WORKER_UID: String(o.workerUid), CODEX_HOME: join(home, '.codex'), FIXTURE_DIR: join(home, 'marks') });
  }
  const tag = `${id}-${arm}-${n}`;
  let r;
  if (arm === 'C') r = await managed(c, { tool: o.tool, dir, env, o, logTo: join(o.evid, `${tag}.log`) });
  else {
    const ran = await launch(command(o.tool, { model: o.model, cap: o.cap, arm, turns: o.turns }), { cwd: dir, input: c.prompt, env, minutes: o.minutes });
    writeFileSync(join(o.evid, `${tag}.log`), `${ran.stdout}\n--- stderr ---\n${ran.stderr}`);
    r = { exit: ran.exit, secs: ran.secs, timed_out: ran.timedOut, ...usage(o.tool, ran.stdout, o.price), launches: 1 };
  }
  const g = c.grade(dir, base);
  const extra = all(r.extra || {});
  delete r.extra;
  return { case: id, arm, trial: n, pass: g.pass && extra.pass, why: [g.why, extra.why].filter(Boolean).join('; '), ...r, repo: dir };
}

/** No model: every grader must fail untouched and spoiled work and pass a right answer; arm C runs on the scripted agent. */
async function dry(evid) {
  const rows = [];
  for (const [id, c] of Object.entries(CASES)) {
    for (const [state, act] of [['untouched', null], ['solved', c.solve], ['spoiled', c.spoil]]) {
      if (state !== 'untouched' && !act) continue;
      const dir = tempRepo('wk-dry-'); PROJECT[c.project](dir);
      git(dir, 'add', '-A'); git(dir, 'commit', '-q', '-m', 'start');
      const base = out(dir, 'rev-parse', 'HEAD');
      if (act) act(dir);
      const want = state === 'solved' || (state === 'untouched' && id === 'L1');
      const g = c.grade(dir, base);
      rows.push({ case: id, arm: state, pass: g.pass === want, got: g.pass, why: g.why });
    }
    if (c.arms.includes('C')) rows.push({ ...(await one(id, 'C', { tool: 'dry', evid, minutes: 1, managedBudget: 1 }, 1)), arm: 'C (scripted agent)' });
  }
  return rows;
}

// ---- command line ------------------------------------------------------------------------------------------------
async function main() {
  const [evid, ...rest] = process.argv.slice(2);
  const opt = {};
  for (let i = 0; i < rest.length; i += 2) opt[rest[i].replace(/^--/, '')] = rest[i + 1];
  const tool = opt.tool || 'dry';
  if (!evid) { process.stderr.write('usage: node test/live.mjs <evidence-dir> --tool dry|claude|codex [--ceiling <usd>] [--cases L2,L3] [--arms A,B,C] [--model <name>] [--cap <usd>] [--minutes <n>] [--trials <n>] [--worker-uid <uid>]\n'); return 2; }
  mkdirSync(evid, { recursive: true });
  let rows;
  if (tool === 'dry') rows = await dry(evid);
  else {
    const auth = opt.auth === 'plan' ? 'plan' : 'key';
    const limited = auth === 'plan' ? Number.isInteger(Number(opt.launches)) && Number(opt.launches) > 0 : Number(opt.ceiling) > 0 && Number.isFinite(Number(opt.ceiling));
    if (process.env.WK_LIVE !== '1' || !limited) { process.stderr.write('live.mjs: ' + tool + ' is a real agent' + (auth === 'plan' ? '' : ' and costs money') + '; set WK_LIVE=1 and ' + (auth === 'plan' ? '--launches <n>' : '--ceiling <usd>') + " (the owner's approved limit) to run it\n"); return 2; }
    const [pin, pout, pcached = pin] = String(opt.price || `${PRICE.input},${PRICE.output},${PRICE.cached}`).split(',').map(Number);
    const o = { tool, evid, auth, model: opt.model, cap: Number(opt.cap || 0.5), minutes: Number(opt.minutes || 10), turns: Number(opt.turns || 30), managedBudget: Number(opt['managed-budget'] || 2), managedLaunches: 12, managedCap: Number(opt['managed-launches']) || null, ceiling: Number(opt.ceiling), launches: Number(opt.launches), price: { input: pin, output: pout, cached: pcached } };
    if (opt['worker-uid']) { // agents and checks as another user (wk run --worker-uid): this script's own git then reads a checkout it does not own
      o.workerUid = Number(opt['worker-uid']);
      const trust = { GIT_CONFIG_COUNT: '1', GIT_CONFIG_KEY_0: 'safe.directory', GIT_CONFIG_VALUE_0: '*' };
      Object.assign(process.env, trust); Object.assign(ENV, trust);
    }
    const cases = String(opt.cases || Object.keys(CASES).join(',')).split(',');
    const arms = String(opt.arms || 'A,B,C').split(',');
    rows = [];
    const used = { usd: 0, launches: 0 };
    for (let n = 1; n <= Number(opt.trials || 1); n++) for (const id of cases) for (const arm of arms) {
      if (!CASES[id]?.arms.includes(arm)) continue;
      const most = arm === 'C' ? o.managedBudget : o.cap; // what this run may cost at most
      const next = auth === 'plan' ? (arm === 'C' ? Math.min(CASES[id].launches || o.managedLaunches, o.managedCap || Infinity) : 1) : most;
      if (!fits(o, used, next)) {
        const why = auth === 'plan' ? 'not run: ' + used.launches + ' of ' + o.launches + ' launches used, and this run may take ' + next : 'not run: $' + used.usd.toFixed(2) + " spent, and this run's limit of $" + next.toFixed(2) + ' would pass the ceiling of $' + o.ceiling.toFixed(2);
        rows.push({ case: id, arm, trial: n, pass: false, why, skipped: true });
        continue;
      }
      const r = await one(id, arm, o, n);
      used.usd += charged(r, most);
      used.launches += auth === 'plan' && arm === 'C' ? Math.min(next, r.launches || next) : next;
      rows.push(r);
      process.stdout.write(`${r.pass ? 'PASS' : 'FAIL'} ${id} ${arm} ${r.secs}s $${(r.usd || 0).toFixed(4)} ${r.why}\n`);
    }
  }
  const total = Math.round(rows.reduce((s, r) => s + (r.usd || 0), 0) * 1e4) / 1e4;
  writeFileSync(join(evid, 'results.json'), `${JSON.stringify({ tool, auth: tool === 'dry' ? 'none' : (opt.auth === 'plan' ? 'plan: usd is the estimate the tool prints at API prices, not a charge' : 'key'), model: opt.model || 'the tool default', at: new Date().toISOString(), total_usd: total, rows }, null, 2)}\n`);
  const cell = (v) => String(v ?? '').replace(/\|/g, '/');
  writeFileSync(join(evid, 'results.md'), `| case | arm | result | seconds | usd | launches | note |\n|---|---|---|---|---|---|---|\n${rows.map((r) => `| ${r.case} | ${cell(r.arm)} | ${r.skipped ? 'not run' : r.pass ? 'pass' : 'FAIL'} | ${cell(r.secs)} | ${cell(r.usd)} | ${cell(r.launches)} | ${cell(r.why)} |`).join('\n')}\n`);
  const bad = rows.filter((r) => !r.pass);
  process.stdout.write(`${bad.length ? 'FAIL' : 'PASS'} ${rows.length - bad.length} of ${rows.length}${tool === 'dry' ? ' grader checks (no model was called)' : `, $${total.toFixed(2)} reported`}\n`);
  for (const r of bad) process.stdout.write(`  ${r.case} ${r.arm}: ${r.why || `grader said ${r.got}`}\n`);
  return bad.length ? 1 : 0;
}
if (process.argv[1] && process.argv[1].endsWith('live.mjs')) process.exit(await main());
