// Worker cap: how many workers run at once on this machine, and whether it is safe to start another.
//   node tools/pm/worker-cap.mjs [--cap N] [--json]
//   node tools/pm/worker-cap.mjs --hook          (PreToolUse hook on the Agent tool, reads the hook JSON on stdin)
// A worker is a worktree of this repo (not the main checkout) that git shows as locked by a live owner (the lock reason
// `pid N start S`; a lock whose pid is gone is stale and not counted), or that has a working program running inside it:
// node, npm, npx, pnpm, yarn, vitest, vite, esbuild, tsx, tsc, claude, codex, chrome (WORKING). A shell, sleep, cat,
// tail or grep left in a folder does not count. Also counts running vitest suites and reads open-file use.
// Prints `workers at once: N (cap 3): ok`, or `... FULL, start no new worker until one finishes` at exactly the cap,
// or `workers at once: N, over the cap of 3: <worktrees>; let them finish before starting more`; second line:
// `full test suites running: K; open files: X of Y`. Then one line per stale lock (`git worktree unlock <path>`), and
// a line saying the process check was skipped when /proc is missing (only locked worktrees are counted then).
// Exit 0: under or at the cap. 1: over the cap. In --hook mode always exit 0: it prints a PreToolUse deny when an
// implementer is started without isolation "worktree" (it could not be counted), or when a worktree worker would start
// while workers at once is already at the cap; otherwise (and on any fault) it prints nothing and lets the call through.
// Test seams: WORKER_CAP_PROC (the /proc root, default /proc), WORKER_CAP_PORCELAIN (the text of
// `git worktree list --porcelain`, default: run git).
import { execFileSync } from 'node:child_process';
import { readFileSync, readdirSync, readlinkSync, realpathSync } from 'node:fs';
import { sep } from 'node:path';
import { isMain, parseArgs } from './lib.mjs';
import { stripPluginPrefix } from './hook-core.mjs';

export const DEFAULT_CAP = 3;
/** Programs that count as a worker doing something. A shell, sleep, cat, tail or grep left in a folder does not. */
export const WORKING = new Set(['node', 'npm', 'npx', 'pnpm', 'yarn', 'vitest', 'vite', 'esbuild', 'tsx', 'tsc', 'claude', 'codex', 'chrome', 'chromium', 'google-chrome']);

/** The worktrees from `git worktree list --porcelain` text; the first is the main checkout. */
export function parseWorktrees(text) {
  const out = [];
  for (const block of String(text).split(/\r?\n\r?\n/)) {
    let cur = null;
    for (const line of block.split(/\r?\n/)) {
      if (line.startsWith('worktree ')) cur = { path: line.slice(9), locked: false, pid: null };
      else if (cur && (line === 'locked' || line.startsWith('locked '))) {
        cur.locked = true;
        const m = /\bpid (\d+)/.exec(line);
        if (m) cur.pid = m[1];
      }
    }
    if (cur) out.push(cur);
  }
  return out;
}

const real = (p) => { try { return realpathSync(p); } catch { return p; } };

/**
 * Workers at once, stale locks, running vitest suites and open-file use, read from git text and a /proc root.
 * A worktree counts when its lock owner is alive (or unknown) or a working program (WORKING) runs inside it.
 */
export function countWorkers({ text, proc = '/proc' }) {
  const wts = parseWorktrees(text).slice(1);
  const roots = wts.map((w) => ({ ...w, root: real(w.path) }));
  const busy = new Set();
  let suites = 0;
  let pids = [];
  let procOk = true;
  try { pids = readdirSync(proc).filter((n) => /^\d+$/.test(n)); } catch { procOk = false; }
  const alive = new Set(pids);
  for (const pid of pids) {
    let cwd = null;
    try { cwd = real(readlinkSync(`${proc}/${pid}/cwd`)); } catch { /* gone or not ours */ }
    let argv = [];
    try { argv = readFileSync(`${proc}/${pid}/cmdline`, 'utf8').split('\0'); } catch { /* gone */ }
    const exe = (argv[0] || '').split(/[\\/]/).pop().replace(/\.exe$/, '');
    if (cwd && WORKING.has(exe)) for (const w of roots) if (cwd === w.root || cwd.startsWith(w.root + sep)) busy.add(w.path);
    if (argv.some((a) => /(^|[\\/])vitest(\.mjs)?$/.test(a)) && !argv.some((a) => /[\\/]workers[\\/]/.test(a))) suites++;
  }
  const staleLock = (w) => w.locked && procOk && w.pid != null && !alive.has(w.pid);
  const workers = roots.filter((w) => busy.has(w.path) || (w.locked && !staleLock(w))).map((w) => w.path);
  const stale = roots.filter((w) => staleLock(w) && !busy.has(w.path)).map((w) => w.path);
  let openFiles = null, maxFiles = null;
  try {
    const f = readFileSync(`${proc}/sys/fs/file-nr`, 'utf8').trim().split(/\s+/).map(Number);
    openFiles = f[0]; maxFiles = f[2];
  } catch { /* unreadable */ }
  return { workers, stale, procOk, suites, openFiles, maxFiles };
}

/** The plain lines, and the exit code (1 over the cap). */
export function formatReport({ workers, cap, suites, openFiles, maxFiles, stale = [], procOk = true }) {
  const n = workers.length;
  const first = n > cap ? `workers at once: ${n}, over the cap of ${cap}: ${workers.join(', ')}; let them finish before starting more`
    : n === cap ? `workers at once: ${n} (cap ${cap}): FULL, start no new worker until one finishes`
    : `workers at once: ${n} (cap ${cap}): ok`;
  const lines = [first, `full test suites running: ${suites}; open files: ${openFiles ?? 'unknown'} of ${maxFiles ?? 'unknown'}`];
  for (const p of stale) lines.push(`stale lock, not counted: ${p} (git worktree unlock ${p})`);
  if (!procOk) lines.push('process check skipped (no /proc): counting locked worktrees only');
  return { text: lines.join('\n'), code: n > cap ? 1 : 0 };
}

/** The deny output for a call that would start a worker, else null. */
export function hookDecision(input, n, workers, cap = DEFAULT_CAP) {
  const ti = input?.tool_input ?? {};
  const deny = (reason) => ({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: reason } });
  if (stripPluginPrefix(ti.subagent_type) === 'implementer' && ti.isolation !== 'worktree') {
    return deny('start the implementer with isolation: "worktree" so it can be counted; the cap is 3');
  }
  if (ti.isolation !== 'worktree' || n < cap) return null;
  return deny(`${n} workers are running (${workers.join(', ')}); wait for one to finish (cap ${cap})`);
}

function gitText(env) {
  if (env.WORKER_CAP_PORCELAIN != null) return env.WORKER_CAP_PORCELAIN;
  return execFileSync('git', ['worktree', 'list', '--porcelain'], { encoding: 'utf8', timeout: 5000, cwd: env.CLAUDE_PROJECT_DIR || process.cwd() });
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  const env = process.env;
  const proc = env.WORKER_CAP_PROC || '/proc';
  if (args.hook) {
    try {
      let input = {};
      try { input = JSON.parse(readFileSync(0, 'utf8')); } catch { return; }
      const { workers } = countWorkers({ text: gitText(env), proc });
      const d = hookDecision(input, workers.length, workers);
      if (d) process.stdout.write(JSON.stringify(d));
    } catch { /* a fault lets the call through */ }
    return;
  }
  const cap = Number(args.cap) > 0 ? Number(args.cap) : DEFAULT_CAP;
  const c = countWorkers({ text: gitText(env), proc });
  const rep = formatReport({ ...c, cap });
  if (args.json) console.log(JSON.stringify({ workers: c.workers.length, worktrees: c.workers, stale: c.stale, procOk: c.procOk, cap, suites: c.suites, openFiles: c.openFiles, maxFiles: c.maxFiles, ok: rep.code === 0 }));
  else console.log(rep.text);
  process.exitCode = rep.code;
}

if (isMain(import.meta.url)) main();
