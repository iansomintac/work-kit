#!/usr/bin/env node
// Proves the tests can fail: breaks each enforcement rule (lib/work.mjs, lib/driver.mjs, bin/wk) in turn and counts
// the tests that catch it.
// A rule whose mutation no test catches is unprotected. Restores the file afterwards, even on error.
import { readFileSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
const FILE = new URL('../lib/work.mjs', import.meta.url);
const HARD = ['test/hardening.test.mjs'];
const MUTANTS = {
  'verify trusts claims': ['let ok = r.exit === 0;', 'let ok = true;'],
  'unjustified work allowed': ["if (!servesReq(t)) e('unjustified'", "if (false) e('unjustified'"],
  'dependency order ignored': ['if (missing.length) throw', 'if (false) throw'],
  'coverage not checked': ["if (!tasks.some((t) => (t.traces || []).includes(r.id))) e('uncovered'", "if (false) e('uncovered'"],
  'reconcile trusts the task list': ['const ok = failing.length === 0 && unfinished.length === 0;', 'const ok = unfinished.length === 0;'],
  'failures never park': ["t.state = t.attempts >= b.max_attempts ? 'parked' : 'failed';\n    logEv(work, t.state === 'parked' ? 'parked' : 'failed', { task: id, by, note: reason });", "t.state = 'failed';"],
  'interrupted work not resumed': ['if (doing) return', 'if (false) return'],
  'approval survives changes': ['return !!(work.approval && work.approval.hash === requirementsHash(work));', 'return !!work.approval;'],
  'CI trusts recorded state': ['if (!good.length) problems.push', 'if (false) problems.push'],
  'scope not enforced': ['if (ok && bad.length)', 'if (false)'],
  'owner-only decisions open to agents': ['if (ownerOnly && !isOwner(work, by)) throw', 'if (false) throw'],
  'builder may review itself': ['if (!by || by === t.builder) throw', 'if (!by) throw'],
  'reopen without limit': ['if (Number(t.reopened || 0) >= 1 && !isOwner(work, by)) throw', 'if (false) throw'],
  'weakened checks accepted': ['if (pinned.length) throw new Error(pinned[0]);', ''],
  'reversible decisions stall on the owner': ['(ownerKinds.includes(d.kind) ? waitingOwner : agentDecides)', 'waitingOwner'],
  'budget ignored': ['if (b.max_cost_usd != null && spent(work) >= b.max_cost_usd) return', 'if (false) return'],
  // Hardening (test/hardening.test.mjs). The third element names the file when it is not lib/work.mjs; the fifth
  // names the tests that must catch it (only those are run, to keep this quick).
  'lock not exclusive': ['const held = pid ? pidAlive(pid) : age < 5000;', 'const held = false;', null, HARD, '^lock:|^one driver'],
  'a slow check overwrites newer state': ["const result = W.runTaskCheck(pick(r, opt), pos[0], { cwd: r }); // the slow part, outside the write lock\n      const v = mutate(r, opt, (w) => W.verify(w, pos[0], { cwd: r, by: opt.by || 'wk', result }));", "const stale = pick(r, opt); const v = W.verify(stale, pos[0], { cwd: r, by: opt.by || 'wk' }); W.saveWork(r, stale);", 'bin/wk', HARD, '^no lost update'],
  'interruptions never park': ['if (t.interrupted >= b.max_attempts) {', 'if (false) {', null, HARD, '^an interrupted dispatch'],
  'tokens reach workers': ['if (allowed && !(ENV_DENY.test(k) && !listed)) out[k] = v;', 'if (allowed) out[k] = v;', null, HARD, 'allowlisted environment|token passes only'],
  'environment not allowlisted': ['if (allowed && !(ENV_DENY.test(k) && !listed)) out[k] = v;', 'if (!(ENV_DENY.test(k) && !listed)) out[k] = v;', null, HARD, 'allowlisted environment|token passes only'],
  'parallel limit ignored': ['.slice(0, Math.max(1, Number(limit) || 1))', '.slice(0, 99)', null, HARD, '^parallel: independent'],
  'a second driver is allowed': ['if (!release) return { code: EXIT.busy', 'if (false) return { code: EXIT.busy', 'lib/driver.mjs', HARD, '^one driver'],
  'a builder branch may change state': ["'--', '.work'], exec).stdout.trim()) return", "'--', '.work'], exec).stdout.trim() && false) return", 'lib/driver.mjs', HARD, '^parallel: a builder that changes'],
  'shadow mode dispatches': ['if (!dispatch) return shadow({ root, id, log, parallel, exec });', '', 'lib/driver.mjs', HARD, '^shadow mode'],
  'reported cost ignored': ['if (usd > 0) save(', 'if (false) save(', 'lib/driver.mjs', HARD, '^cost:'],
  'protected files may be changed': ['(no.some((r) => r.test(f)) || (yes.length > 0', '((yes.length > 0', null, HARD, '^protected files'],
  'done despite a protected file changed': ["if (bad.length) results.push({ accept: 'scope'", "if (false) results.push({ accept: 'scope'", null, HARD, '^protected files'],
  'worker runs as the driver': ["detached: process.platform !== 'win32', ...(user || {}) });", "detached: process.platform !== 'win32' });", 'bin/wk', HARD, '^separate worker user'],
  'checks run as the driver': ['const exec = { env: base, ...(user || {}) };', 'const exec = { env: base };', 'bin/wk', HARD, 'separate worker user:'],
  'work that could not be committed counts as landed': ["if (!commitLoose(dir, task, exec, ['.']) || W.git(dir, ['status', '--porcelain'], exec).stdout.trim()) return", 'if (false) return', 'lib/driver.mjs', HARD, 'cannot commit'],
  // Results handed to the controller, semantic planning, protected checks, one host (the owner's review of 2026-12-07).
  'a planner rewrites verified work': ['else if (settled(old)) notes.push(', 'else if (false) notes.push(', null, null, '^a planner writes only'],
  'the planner reviews its own plan': ['if (name(by) === name(work.planner)) throw', 'if (false) throw', null, null, '^complex work: a reader'],
  // Found by the independent review of those changes.
  'the planner reviews its plan under another spelling': ["const name = (x) => String(x ?? '').trim().toLowerCase();", 'const name = (x) => x;', null, null, '^a plan review covers'],
  'a review outlives the requirements it read': ['const moved = work.plan_review?.requirements !== requirementsHash(work);', 'const moved = false;', null, null, '^a plan review covers'],
  'a malformed proposal is stored': ['    return !bad.length;', '    return true;', null, null, '^a malformed proposal'],
  'an empty proposal deletes the requirements': ['  if (reqs.length) work.requirements = merge(work.requirements, reqs);', '  if (list(p.requirements)) work.requirements = reqs;', null, null, '^a malformed proposal'],
  'an unreviewed task is built beside others': [' && !unseen.has(t.id)', '', null, null, '^tasks built side by side'],
  'not-needed work goes round forever': ["t.state = t.not_needed > 1 ? 'parked' : 'todo';", "t.state = 'todo';", null, null, '^a task found not needed'],
  'a task sent back keeps a pin on its check': ['    delete t.pin; // it never started', '    // it never started', null, null, '^a task found not needed'],
  'a changed pinned check crashes the run': ["if (pins.length) return { action: 'ask-owner', decisions: []", "if (false) return { action: 'ask-owner', decisions: []", null, HARD, '^a check that decides done'],
  'root runs the worker\'s git settings': ["if (st.uid !== 0 && lstatSync(join(cwd, '.work')).uid === 0) return", 'if (false) return', null, HARD, '^root in a separate-user checkout'],
  'a pipe in place of the result holds the loop': [' | (constants.O_NONBLOCK || 0));', ');', 'lib/driver.mjs', HARD, '^a named pipe'],
  'results are asked for where a sandbox cannot write': ["process.platform !== 'win32' && existsSync('/tmp') ? '/tmp' : tmpdir()", "join(root, '.git')", 'lib/driver.mjs', HARD, '^agents hand results'],
  'any refused push is blamed on another machine': ["if (/non-fast-forward|fetch first/.test(r.stderr || '')) return", "if (/rejected|non-fast-forward|fetch first/.test(r.stderr || '')) return", 'lib/driver.mjs', HARD, '^a push the remote refuses'],
  'the launch limit on a plan sign-in is not kept': ["return o.auth === 'plan' ? (used.launches || 0) + next <= o.launches :", "return o.auth === 'plan' ? true :", 'test/live.mjs', HARD, '^live pilot'],
  'a managed run counts only its builders as launches': ['(?!done|approve-requirements|ask-owner|stop|reconcile)', '(?=start)', 'test/live.mjs', HARD, '^live pilot'],
  'the prompt does not name the result file': ['out ? `${prompt}\\n\\nResult file: ${out}` : prompt', 'prompt', 'lib/driver.mjs', HARD, '^agents hand results'],
  'claude is not given the folder of its result file': ["if (agent === 'claude' && env.WK_OUT) argv.push('--add-dir', dirname(env.WK_OUT));", '', 'lib/driver.mjs', HARD, '^agents hand results'],
  'what a builder left uncommitted stays uncommitted': ['const lost = !commitLoose(root, j.task, exec, mine.map(', 'const lost = false && !commitLoose(root, j.task, exec, mine.map(', 'lib/driver.mjs', HARD, '^a builder that may not commit'],
  'loose files from before the builder are swept into its commit': ['.filter(([path, now]) => j.before.get(path) !== now)', '', 'lib/driver.mjs', HARD, '^a builder that may not commit'],
  'what a builder staged under .work/ is committed with its work': ["`${task}: work the builder left uncommitted`, '--', ...names], exec)", '`${task}: work the builder left uncommitted`], exec)', 'lib/driver.mjs', HARD, '^a builder that may not commit'],
  'a removal the builder staged is handed to git add, which refuses it': ["mine.filter(([, now]) => /(^|;).[^ ]:/.test(now)).map(([path]) => literal(path))", 'mine.map(([path]) => literal(path))', 'lib/driver.mjs', HARD, '^a builder that may not commit'],
  'work the loop could not commit counts as verified': ['if (lost) result = {', 'if (false) result = {', 'lib/driver.mjs', HARD, '^a builder that may not commit'],
  'the builder is not told a refused command did nothing': ['and a refused command has done nothing. ', '', 'lib/driver.mjs', HARD, '^a builder that may not commit'],
  'cached input is priced as fresh input': ['cached * (price.cached ?? price.input)', 'cached * price.input', 'test/live.mjs', HARD, '^live pilot'],
  'a requirement the planner did not send is dropped': ['if (reqs.length) work.requirements = merge(work.requirements, reqs);', 'if (reqs.length) work.requirements = reqs;', null, null, '^a planner sends only what it changes'],
  'an ask the planner did not send is dropped': ['if (asks.length) work.asks = merge(work.asks, asks);', 'if (asks.length) work.asks = asks;', null, null, '^a planner sends only what it changes'],
  'the plan reviewer may fail a plan over a decision': ["open decisions are not the plan's to settle, so raise none, ", '', 'lib/driver.mjs', HARD, '^agents hand results'],
  'a later run writes over an agent log': ['appendFileSync(join(logDir,', 'writeFileSync(join(logDir,', 'bin/wk', HARD, '^agents hand results'],
  'a launch that reported nothing counts as free': ['return row.usd > 0 && !row.timed_out ? row.usd : Math.max(row.usd || 0, limit);', 'return row.usd || 0;', 'test/live.mjs', HARD, '^live pilot'],
  'a plan reviewer may refuse plans without end': ['Number(pr.refused || 0) >= PLAN_REFUSALS) {', 'false) {', null, null, '^complex work: after three plans'],
  'a passed plan does not start the count of refusals again': ['refused: pass || isOwner(work, by) ? 0 :', 'refused: isOwner(work, by) ? 0 :', null, null, '^complex work: after three plans'],
  'anyone sends a refused plan back once more': ['if (!isOwner(work, by)) throw new Error(`only the owner (${work.owner}) sends a refused plan back once more`);', '', null, null, '^complex work: after three plans'],
  'complex work starts without a plan review': ["if (work.tier === 'complex' && unreviewed(work).includes(id)) throw", 'if (false) throw', null, null, '^complex work: a reader'],
  'a task needs no reason': ["if (work.tier === 'complex' && (t.traces || []).length && !t.why &&", 'if (false &&', null, null, '^complex work: each task says why'],
  'a repeated task is accepted': ["if (twins.has(key)) e('duplicate'", "if (false) e('duplicate'", null, null, '^complex work: each task says why'],
  'work its requirement does not need is built': ['if (!result.ok && served?.length) {', 'if (false) {', null, HARD, '^a task whose requirement already passes'],
  'a result that is only a link is read': ['constants.O_RDONLY | (constants.O_NOFOLLOW || 0)', 'constants.O_RDONLY', 'lib/driver.mjs', HARD, '^agents hand results'],
  'a failed review is recorded as a pass': ["W.review(x, n.task, { by: actor, pass: verdict === 'pass',", 'W.review(x, n.task, { by: actor, pass: true,', 'lib/driver.mjs', HARD, "^a reviewer.s verdict"],
  'a rejected plan is built anyway': ["W.reviewPlan(x, { by: actor, pass: verdict === 'pass',", 'W.reviewPlan(x, { by: actor, pass: true,', 'lib/driver.mjs', HARD, '^a rejected plan is corrected'],
  'an agent inside the run records through the command line': ['if (process.env.WK_ROLE && AGENT_REFUSED.has(cmd)) fail(', 'if (false) fail(', 'bin/wk', HARD, "^a reviewer.s verdict"],
  'protected files are not compared in CI': ['if (bad.length) problems.push(`${work.id}: protected files changed', 'if (false) problems.push(`${work.id}: protected files changed', null, HARD, '^CI on a fresh clone'],
  'a clone without the base vouches for protected files': ["`], exec).status !== 0) problems.push(`${work.id}: cannot compare", "`], exec).status === 99) problems.push(`${work.id}: cannot compare", null, HARD, '^CI on a fresh clone'],
  'a builder outlives its killed driver': ['const left = reap ? reap() : 0;', 'const left = 0;', 'lib/driver.mjs', HARD, '^a builder left running'],
  'CI runs the wk the pull request brought': ['      - run: node .work-kit/bin/wk check --rerun', '      - run: node bin/wk check --rerun', 'install/install.mjs', HARD, '^the CI gate runs work-kit'],
  'a second host carries on behind the first': ['if (behind) return { code: EXIT.stopped', 'if (false) return { code: EXIT.stopped', 'lib/driver.mjs', HARD, '^one host drives'],
  'a rename hides a protected file': ["'--name-only', '--no-renames', base", "'--name-only', base", null, HARD, '^scope sees renames'],
  'a crashing reviewer is retried for ever': ["if (save((x) => W.dispatch(x, n.task, { by: actor, role: 'reviewer' })).parked)", 'if (false)', 'lib/driver.mjs', HARD, '^a reviewer that takes'],
  'a crashing planner is retried for ever': ['if (work.interrupted >= b.max_attempts) {', 'if (false) {', null, HARD, '^a planner that takes'],
  'the time limit does not end the step': ["killTree(child); child.stdout.destroy(); child.stderr.destroy(); end(", "child.kill('SIGKILL'); if (false) end(", 'bin/wk', HARD, '^an agent that outlives'],
  'a user branch with the loop\'s name is deleted': ['if (!mine.has(b) && ', 'if (false && ', 'lib/driver.mjs', HARD, '^parallel: a branch of yours'],
  'an agent that cannot start costs the task its attempts': ["if (out) collect(out, exec); return { error: e.message }; }", "log(e.message); return {}; }", 'lib/driver.mjs', HARD, 'cannot be started'],
  'work that is already done still costs an agent': ['if (b.met) { log(', 'if (false) { log(', 'lib/driver.mjs', HARD, '^work that is already done'],
  'a check failing before the work is not recorded': ['t.red ||= { at: result.ev.at, commit: result.ev.commit, exit: result.ev.exit ?? null, ok: false };', '', null, HARD, '^a fix is seen failing'],
  'a failing agent is charged to the task': ['if (ran.failed && stamp(j.cwd) === at) j.idle = ran.failed;', '', 'lib/driver.mjs', HARD, '^an agent that fails without'],
  'run state is left uncommitted between steps': ['const behind = keep(); // what the last step recorded', 'const behind = null; // what the last step recorded', 'lib/driver.mjs', HARD, '^wk run commits its state'],
  'the default branch is pushed': ["if (['main', 'master', o.defaultBranch].includes(branch)) return say(", 'if (false) return say(', 'lib/driver.mjs', HARD, '^wk run commits its state'],
  'a push when the remote cannot name its default branch': ['if (o.defaultBranch == null) return say(', 'if (false) return say(', 'lib/driver.mjs', HARD, '^wk run commits its state'],
  'the driver pushes through hooks the worker can write': ['if (exec?.uid != null) return say(', 'if (false) return say(', 'lib/driver.mjs', HARD, '^a separate worker user with --push'],
  'already met from work nobody committed': ['if (result.ok && dirty) return', 'if (false) return', null, HARD, '^already met is only said'],
  'a killed agent is charged to the task': ["else end('', '', code || signal ? said : '');", "else end('', '', code ? said : '');", 'bin/wk', HARD, '^an agent that fails without'],
  'an edit to an already changed file is not seen': ['[W.gitHead(cwd, exec), ...st, diff, ...untracked]', '[W.gitHead(cwd, exec), ...st]', 'lib/driver.mjs', HARD, '^an agent that fails without'],
  'Ctrl-C loses what the run recorded': ["process.on('exit', onExit);", '', 'lib/driver.mjs', HARD, '^Ctrl-C on wk run'],
  'secret-looking names pass': ['(TOKEN|SECRET|PASSWORD|PASSWD|CREDENTIALS?|API_?KEY)(_FILE)?$/i', 'TOKEN$/', null, HARD, '^secret-looking'],
  'a worktree that cannot be made charges the task': ["save((x) => { delete x.tasks.find((y) => y.id === j.task).run; });\n        continue;", "save((x) => W.verify(x, j.task, { cwd: root, by: 'wk', result: { ok: false, reason: 'no worktree', human: false, ev: { ok: false } } }));\n        continue;", 'lib/driver.mjs', HARD, 'no commit yet'],
};
const KIT = new URL('..', import.meta.url);
let unprotected = 0;
for (const [name, [from, to, file, tests, only]] of Object.entries(MUTANTS)) {
  const target = file ? new URL(file, KIT) : FILE;
  const original = readFileSync(target, 'utf8');
  if (!original.includes(from)) { console.log(`MISSING  ${name}: mutation site not found`); unprotected++; continue; }
  try {
    writeFileSync(target, original.replace(from, to));
    const r = spawnSync(process.execPath, ['--test', ...(only ? [`--test-name-pattern=${only}`] : []), ...(tests || ['test/work.test.mjs', 'test/conformance.test.mjs'])], { cwd: KIT, encoding: 'utf8', env: { ...process.env, NODE_NO_WARNINGS: '1' } });
    const failed = Number((/^# fail (\d+)/m.exec(r.stdout) || [])[1] || 0);
    console.log(`${failed ? 'caught ' : 'MISSED '}  ${name}: ${failed} failing test(s)`);
    if (!failed) unprotected++;
  } finally { writeFileSync(target, original); }
}
console.log(`${Object.keys(MUTANTS).length - unprotected}/${Object.keys(MUTANTS).length} mutations caught`);
process.exit(unprotected ? 1 : 0);
