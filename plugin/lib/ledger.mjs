// plugin/lib/ledger.mjs — a directory of records and the rules between them.
import { readdirSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, basename, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseRecord, validateRecord, serializeRecord, TYPES } from './record.mjs';

export function loadClasses(ledgerDir) {
  const text = readFileSync(join(ledgerDir, 'classes.md'), 'utf8');
  return [...text.matchAll(/^\| `([a-z0-9-]+)` \|/gm)].map(m => m[1]);
}

// An additive sibling of loadClasses: that function returns string[] and lintLedger passes
// it straight to validateRecord for class-membership checks, so its return type must not
// change. This one carries the full row — short form and the `standing` column — for the
// `lessons` command to read.
export function loadClassTable(ledgerDir) {
  const text = readFileSync(join(ledgerDir, 'classes.md'), 'utf8');
  return [...text.matchAll(/^\| `([a-z0-9-]+)` \| (.*?) \|(.*?)\|\s*$/gm)].map(m => ({
    name: m[1],
    shortForm: m[2].trim(),
    standing: m[3].trim().toLowerCase() === 'yes',
  }));
}

// The one place the ledger root is resolved, so bin/ledger.mjs and bin/evals.mjs agree.
// An eval case runs in a scratch directory and may only set EVAL_* variables, so the copied
// ledger's root is given relative to that directory. Checked before STUDIO_LEDGER_ROOT so a
// session-wide override cannot leak an eval's writes into the real ledger.
const SELF_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
export function resolveLedgerRoot(explicit, { home = homedir(), self = SELF_ROOT } = {}) {
  // `--root` with no value parses to true; taking it would put the ledger under a directory
  // literally named "true".
  if (explicit === true) throw new Error('--root needs a path');
  if (explicit) return explicit;
  if (process.env.EVAL_STUDIO_LEDGER_ROOT) return resolve(process.cwd(), process.env.EVAL_STUDIO_LEDGER_ROOT);
  if (process.env.STUDIO_LEDGER_ROOT) return process.env.STUDIO_LEDGER_ROOT;
  return self;
}

export function loadLedger(root) {
  const ledgerDir = join(root, 'ledger');
  const classes = loadClasses(ledgerDir);
  const records = [];
  for (const type of TYPES) {
    const dir = join(ledgerDir, `${type}s`);
    if (!existsSync(dir)) continue;
    for (const f of readdirSync(dir).filter(x => x.endsWith('.md'))) {
      const path = join(dir, f);
      const { fm, body } = parseRecord(readFileSync(path, 'utf8'));
      records.push({ fm, body, path, id: basename(f, '.md'), type });
    }
  }
  return { root, ledgerDir, classes, records };
}

export function byId(ledger, id) { return ledger.records.find(r => r.id === id); }

export function lintLedger(ledger) {
  const problems = [];
  const seen = new Map();
  for (const r of ledger.records) {
    for (const m of validateRecord(r, { classes: ledger.classes, idFromPath: r.id, typeFromPath: r.type })) {
      problems.push({ id: r.id, message: m });
    }
    if (seen.has(r.id)) problems.push({ id: r.id, message: `duplicate id, also at ${seen.get(r.id)}` });
    seen.set(r.id, r.path);
  }
  const namedBy = new Map();
  for (const r of ledger.records) {
    const s = r.fm.supersedes;
    if (!s) continue;
    const target = byId(ledger, s);
    if (!target) { problems.push({ id: r.id, message: `supersedes ${s} which is missing` }); continue; }
    // A proposed record's supersedes is an intention, not an act: the target is meant to stay live
    // until someone ratifies the replacement. So a proposed namer neither demands that the target
    // be superseded nor counts towards the exactly-one rule below. Every other status does.
    if (r.fm.status === 'proposed') continue;
    if (target.fm.status !== 'superseded') problems.push({ id: r.id, message: `supersedes ${s} but its status is ${target.fm.status}, not superseded` });
    namedBy.set(s, (namedBy.get(s) ?? 0) + 1);
  }
  for (const r of ledger.records) {
    if (r.fm.status === 'superseded') {
      const n = namedBy.get(r.id) ?? 0;
      if (n !== 1) problems.push({ id: r.id, message: `status superseded but named by ${n} newer records (expected 1)` });
    }
  }
  const reportedCycles = new Set();
  for (const r of ledger.records) {
    const path = [r.id];
    let cur = r;
    while (cur && cur.fm.supersedes) {
      const next = cur.fm.supersedes;
      if (path.includes(next)) {
        const cycleMembers = path.slice(path.indexOf(next));
        const key = [...cycleMembers].sort().join(',');
        if (!reportedCycles.has(key)) {
          reportedCycles.add(key);
          problems.push({ id: r.id, message: `supersedes chain is a cycle: ${cycleMembers.concat(next).join(' → ')}` });
        }
        break;
      }
      path.push(next);
      cur = byId(ledger, next);
    }
  }
  return problems;
}

export function chain(ledger, id) {
  const older = [];
  const olderSeen = new Set([id]);
  let cur = byId(ledger, id);
  while (cur && cur.fm.supersedes) {
    if (olderSeen.has(cur.fm.supersedes)) break;
    olderSeen.add(cur.fm.supersedes);
    older.push(cur.fm.supersedes);
    cur = byId(ledger, cur.fm.supersedes);
  }
  const newer = [];
  const newerSeen = new Set([id]);
  let target = id;
  for (;;) {
    const next = ledger.records.find(r => r.fm.supersedes === target);
    if (!next) break;
    if (newerSeen.has(next.id)) break;
    newerSeen.add(next.id);
    newer.push(next.id);
    target = next.id;
  }
  return { older, newer };
}

export function writeRecord(ledger, rec) {
  writeFileSync(rec.path, serializeRecord(rec.fm, rec.body).replace(/\n*$/, '\n'));
}
