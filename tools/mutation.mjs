#!/usr/bin/env node
// Proves the tests can fail: breaks each enforcement rule in lib/work.mjs in turn and counts the tests that catch it.
// A rule whose mutation no test catches is unprotected. Restores the file afterwards, even on error.
import { readFileSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
const FILE = new URL('../lib/work.mjs', import.meta.url);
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
};
const original = readFileSync(FILE, 'utf8');
let unprotected = 0;
try {
  for (const [name, [from, to]] of Object.entries(MUTANTS)) {
    if (!original.includes(from)) { console.log(`MISSING  ${name}: mutation site not found`); unprotected++; continue; }
    writeFileSync(FILE, original.replace(from, to));
    const r = spawnSync(process.execPath, ['--test', 'test/work.test.mjs', 'test/conformance.test.mjs'], { cwd: new URL('..', import.meta.url), encoding: 'utf8', env: { ...process.env, NODE_NO_WARNINGS: '1' } });
    const failed = Number((/^# fail (\d+)/m.exec(r.stdout) || [])[1] || 0);
    console.log(`${failed ? 'caught ' : 'MISSED '}  ${name}: ${failed} failing test(s)`);
    if (!failed) unprotected++;
  }
} finally { writeFileSync(FILE, original); }
console.log(`${Object.keys(MUTANTS).length - unprotected}/${Object.keys(MUTANTS).length} mutations caught`);
process.exit(unprotected ? 1 : 0);
