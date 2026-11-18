// `brain triage delete --approved <file>`: removes only sessions that a fresh triage still calls safe.
// No process is started here; the removal goes through the injected ctx.rm(argv).
//
// Real flags of `claude rm` (read with `claude rm --help`):
//   --discard-unpushed <commit>@<worktree-id>   and   --force-remove-worktree <worktree-id>
// These are the only two. NEITHER is ever passed: argv is exactly ['rm', id].
import { readFileSync } from 'node:fs';
import { runTriage } from './triage_run.mjs';
import { removedLine, refusedLine, keptLine, deleteSummary } from './triage_report.mjs';

const USAGE = 'usage: brain triage delete --approved <file> (the file needs at least one "APPROVE <id>" line)';
const JUNCTION = 'node_modules junction present: run brain worktree rm first';
const GROUPS = ['running', 'needsYou', 'finish', 'park', 'leave', 'safeIfRuled', 'unmatched', 'unreadable'];

export function approvedIds(text) {
  const ids = [];
  for (const line of String(text).split(/\r?\n/)) {
    const m = /^APPROVE ([0-9A-Za-z-]{4,})\b/.exec(line);
    if (m && !ids.includes(m[1])) ids.push(m[1]);
  }
  return ids;
}

export function runTriageDelete(ctx, argv) {
  const ai = argv.indexOf('--approved');
  if (argv.length !== 2 || ai !== 0 || !argv[1] || argv[1].startsWith('--')) return { stdout: USAGE + '\n', code: 2 };
  let text;
  try { text = readFileSync(argv[1], 'utf8'); } catch { return { stdout: USAGE + '\n', code: 2 }; }
  const ids = approvedIds(text);
  if (ids.length === 0) return { stdout: USAGE + '\n', code: 2 };

  // Recompute now; the approved file's earlier list is never trusted.
  const { res } = runTriage(ctx, {});
  let removed = 0, refused = 0, kept = 0;
  const out = [];
  for (const id of ids) {
    const safe = res.safe.find(e => e.job.id === id);
    if (safe && !safe.junction) {
      const r = ctx.rm(['rm', id]);
      if (r && r.status === 0) { removed++; out.push(removedLine(id)); }
      else {
        kept++;
        out.push(keptLine(id, String((r && r.stderr) || '').split('\n').find(l => l.trim()) || 'no reason given'));
      }
      continue;
    }
    refused++;
    let reason = 'unknown id';
    if (safe) reason = JUNCTION;
    else {
      for (const g of GROUPS) {
        const e = res[g].find(x => x.job.id === id);
        if (e) { reason = e.reason; break; }
      }
    }
    out.push(refusedLine(id, reason));
  }
  out.push(deleteSummary(removed, refused, kept));
  return { stdout: out.join('\n') + '\n', code: refused === 0 && kept === 0 ? 0 : 1 };
}
