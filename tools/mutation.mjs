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
  'checks run as the driver': ['const exec = { env: base, ...(user || {}) };', 'const exec = { env: base };', 'bin/wk', HARD, '^separate worker user'],
  'work that could not be committed counts as landed': ["if (!staged || W.git(dir, ['status', '--porcelain'], exec).stdout.trim()) return", 'if (false) return', 'lib/driver.mjs', HARD, 'cannot commit'],
  'separate-user mode attempts planning': ['if (exec?.uid != null && [', 'if (false && [', 'lib/driver.mjs', HARD, '^separate worker user'],
  'a rename hides a protected file': ["'--name-only', '--no-renames', base", "'--name-only', base", null, HARD, '^scope sees renames'],
  'a crashing reviewer is retried for ever': ["if (save((x) => W.dispatch(x, n.task, { by: actor, role: 'reviewer' })).parked)", 'if (false)', 'lib/driver.mjs', HARD, '^a reviewer that takes'],
  'a crashing planner is retried for ever': ['if (work.interrupted >= b.max_attempts) {', 'if (false) {', null, HARD, '^a planner that takes'],
  'the time limit does not end the step': ["killTree(child); child.stdout.destroy(); child.stderr.destroy(); end(", "child.kill('SIGKILL'); if (false) end(", 'bin/wk', HARD, '^an agent that outlives'],
  'a user branch with the loop\'s name is deleted': ['if (!mine.has(b) && ', 'if (false && ', 'lib/driver.mjs', HARD, '^parallel: a branch of yours'],
  'an agent that cannot start costs the task its attempts': ["catch (e) { return { error: e.message }; }", "catch (e) { log(e.message); return {}; }", 'lib/driver.mjs', HARD, 'cannot be started'],
  'work that is already done still costs an agent': ['if (b.met) { log(', 'if (false) { log(', 'lib/driver.mjs', HARD, '^work that is already done'],
  'a check failing before the work is not recorded': ['t.red ||= { at: result.ev.at, commit: result.ev.commit, exit: result.ev.exit ?? null, ok: false };', '', null, HARD, '^a fix is seen failing'],
  'a failing agent is charged to the task': ['if (ran.failed && stamp(j.cwd) === at) j.idle = ran.failed;', '', 'lib/driver.mjs', HARD, '^an agent that fails without'],
  'run state is left uncommitted between steps': ['keep(); // what the last step recorded', '// what the last step recorded', 'lib/driver.mjs', HARD, '^wk run commits its state'],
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
