// `brain worktree rm --approved <file>`: removes approved git worktrees, checks first, touches after.
// Order: every check for a path runs before anything is changed. Only then is a node_modules junction
// (if any) unlinked (the link alone, never its target), `git worktree remove <path>` run, and, if git
// refuses, the junction put back. `--force` and `-f` are never passed, anywhere.
import { readFileSync, readdirSync, existsSync, lstatSync, readlinkSync, symlinkSync, unlinkSync, realpathSync } from 'node:fs';
import { resolve, join, isAbsolute } from 'node:path';
import { spawnSync } from 'node:child_process';
import { gitFacts } from './facts_git.mjs';
import { readJobs } from './facts_jobs.mjs';
import { PROTECTED_FOLDERS, PROTECTED_IDS, isLive } from './triage.mjs';

const USAGE = 'usage: brain worktree rm --approved <file> (the file needs at least one "APPROVE-PATH <path>" line)';
const OWN_WORKTREE = 'pm-brain';

const norm = s => s.split(String.fromCharCode(92)).join('/').toLowerCase().replace(/\/+$/, '');
const real = p => { try { return norm(realpathSync.native(p)); } catch { return norm(resolve(p)); } };
const within = (inner, outer) => inner === outer || inner.startsWith(outer + '/');

export function approvedPaths(text) {
  const out = [];
  for (const line of String(text).split(/\r?\n/)) {
    const m = /^APPROVE-PATH (.+)$/.exec(line);
    if (m && !out.includes(m[1].trim())) out.push(m[1].trim());
  }
  return out;
}

const firstLine = s => String(s || '').split('\n').find(l => l.trim()) || 'no reason given';

function removeLink(link) {
  if (process.platform === 'win32') {
    // rmdir without /s and /q: removes only the link, never the target's contents.
    const r = spawnSync('cmd', ['/c', 'rmdir', link], { encoding: 'utf8' });
    return r.status === 0;
  }
  try { unlinkSync(link); return true; } catch { return false; }
}

// Returns a refusal reason, or null when every check passes.
function checks(path, ctx, run, jobs) {
  if (!isAbsolute(path)) return 'not an absolute path';
  if (!existsSync(path)) return 'not a worktree: folder missing';
  const p = real(path);
  const git = (...args) => run(['--no-optional-locks', ...args], path) || { code: -1, stdout: '', stderr: '' };
  const wl = git('worktree', 'list', '--porcelain');
  if (wl.code !== 0) return `not a worktree: ${firstLine(wl.stderr)}`;
  const entries = wl.stdout.split(/\r?\n\r?\n/).map(e => e.split(/\r?\n/).find(l => l.startsWith('worktree '))).filter(Boolean).map(l => l.slice(9));
  const idx = entries.findIndex(e => real(e) === p);
  if (idx < 0) return 'not a worktree of its repo';
  if (idx === 0) return 'main checkout';
  const prot = PROTECTED_FOLDERS.find(f => p.includes(norm(f)));
  if (prot) return `protected folder ${prot}`;
  if (p.includes(OWN_WORKTREE)) return `this run's own worktree (${OWN_WORKTREE})`;
  const f = gitFacts(path, { run });
  if (f.error) return `cannot read git state: ${f.error}`;
  if (f.locked) return 'locked';
  if (f.dirty !== false) return 'dirty: uncommitted changes';
  if (f.ignored !== 0) return 'ignored files present';
  const pushed = f.hasUpstream && f.unpushed === 0;
  if (!pushed && f.merged !== 'ancestor' && f.merged !== 'content') return 'unpushed or not merged';
  for (const j of jobs) {
    if (j.error || !j.cwd) continue;
    if (PROTECTED_IDS.includes(j.id) && within(real(j.cwd), p)) return `protected session ${j.id} works inside it`;
    if (!isLive(j)) continue;
    if (within(real(j.cwd), p)) return `live job ${j.id} (${j.state}) works inside it`;
  }
  return null;
}

export function runWorktreeRm(ctx, argv) {
  const run = ctx.gitRun;
  if (argv.length !== 2 || argv[0] !== '--approved' || !argv[1] || argv[1].startsWith('--')) return { stdout: USAGE + '\n', code: 2 };
  let text;
  try { text = readFileSync(argv[1], 'utf8'); } catch { return { stdout: USAGE + '\n', code: 2 }; }
  const paths = approvedPaths(text);
  if (paths.length === 0) return { stdout: USAGE + '\n', code: 2 };

  try { readdirSync(ctx.jobsDir); } catch { return { stdout: 'REFUSED all: jobs unreadable (cannot tell who works inside)\n', code: 1 }; }
  const jobs = readJobs(ctx.jobsDir);
  // Phase 1: all checks, before anything is touched.
  const verdicts = paths.map(path => ({ path, reason: checks(path, ctx, run, jobs) }));

  // Phase 2: act on the ones that passed.
  let removed = 0, refused = 0;
  const out = [];
  for (const { path, reason } of verdicts) {
    if (reason) { refused++; out.push(`REFUSED ${path}: ${reason}`); continue; }
    const link = join(resolve(path), 'node_modules');
    let target = null;
    try { if (lstatSync(link).isSymbolicLink()) target = readlinkSync(link); } catch { /* no junction */ }
    if (target !== null && !removeLink(link)) { refused++; out.push(`REFUSED ${path}: could not remove the node_modules junction`); continue; }
    const main = run(['--no-optional-locks', 'worktree', 'list', '--porcelain'], path).stdout.split(/\r?\n/).find(l => l.startsWith('worktree '));
    const r = run(['--no-optional-locks', 'worktree', 'remove', path], main ? main.slice(9) : path) || { code: -1, stderr: '' };
    if (r.code === 0) { removed++; out.push(`REMOVED ${path}`); continue; }
    refused++;
    if (target !== null) {
      try {
        symlinkSync(target, link, 'junction');
        out.push(`RESTORED ${path}: git refused: ${firstLine(r.stderr)}`);
      } catch (e) { out.push(`RESTORE FAILED ${path}: ${e.message}; junction target was ${target}; git refused: ${firstLine(r.stderr)}`); }
    } else out.push(`REFUSED ${path}: git refused: ${firstLine(r.stderr)}`);
  }
  out.push(`removed ${removed}, refused ${refused}`);
  return { stdout: out.join('\n') + '\n', code: refused === 0 ? 0 : 1 };
}
