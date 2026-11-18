// Shared helpers for the PM scripts (tools/pm/*.mjs): run a child, keep its output in a file, print one short line.
import { spawn, execFile } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { constants } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

/** Where full outputs go: PM_OUT_DIR (test seam) or .pm-out/ in the current directory (git-ignored). */
export function outDir() {
  const dir = resolve(process.env.PM_OUT_DIR || join(process.cwd(), '.pm-out'));
  mkdirSync(dir, { recursive: true });
  return dir;
}

export const stamp = () => new Date().toISOString().replace(/[:.]/g, '-');

/** A seam env var holds a JSON array command that replaces the real one; its args are appended. */
export function command(seamVar, real) {
  const raw = process.env[seamVar];
  if (!raw) return { cmd: real, seam: false };
  const cmd = JSON.parse(raw);
  if (!Array.isArray(cmd) || cmd.length === 0 || !cmd.every((p) => typeof p === 'string')) throw new Error(`${seamVar} must be a JSON array of strings`);
  return { cmd, seam: true };
}

/** After the child exits (or is killed), how long to wait for its pipes to close before resolving anyway. */
export const CLOSE_GRACE_MS = 500;

/** Kills the child's whole process tree: its process group on POSIX (it was spawned detached), taskkill /T on Windows. */
function killTree(child) {
  if (process.platform === 'win32') {
    execFile('taskkill', ['/pid', String(child.pid), '/T', '/F'], { windowsHide: true }, () => child.kill());
    return;
  }
  try { process.kill(-child.pid, 'SIGKILL'); } catch { child.kill('SIGKILL'); }
}

const NPM_TEST = fileURLToPath(new URL('../npm-test.mjs', import.meta.url));

/** The JS file a package's bin entry names, or null. */
function binOf(pkgDir, name) {
  const pj = join(pkgDir, 'package.json');
  if (!existsSync(pj)) return null;
  const { bin } = JSON.parse(readFileSync(pj, 'utf8'));
  const rel = typeof bin === 'string' ? bin : bin?.[name];
  const file = rel ? join(pkgDir, rel) : null;
  return file && existsSync(file) ? file : null;
}

/** Codex's JS entry on Windows: the global npm folders, then a local install. Throws when none is found. */
const requireFrom = (cwd, id) => createRequire(join(cwd, 'noop.js')).resolve(id);

function codexEntry({ env, cwd, execPath, resolveLocal }) {
  const dirs = [
    env.npm_config_prefix && join(env.npm_config_prefix, 'node_modules'),
    env.APPDATA && join(env.APPDATA, 'npm', 'node_modules'),
    join(dirname(execPath), 'node_modules'),
  ].filter(Boolean);
  for (const d of dirs) {
    const f = binOf(join(d, '@openai', 'codex'), 'codex');
    if (f) return f;
  }
  try {
    const f = binOf(dirname(resolveLocal(cwd, '@openai/codex/package.json')), 'codex');
    if (f) return f;
  } catch { /* not installed locally */ }
  throw new Error(`cannot run codex without a shell on Windows: @openai/codex not found under ${dirs.join(', ')} or ${cwd}`);
}

/**
 * Nothing runs through a shell. On Windows npm, npx and codex are .cmd shims that need one, so they become
 * node + their JS entry: `npm test` -> tools/npm-test.mjs (what the test script runs), `npx vitest` -> vitest's
 * vitest.mjs, `codex` -> @openai/codex's bin. gh and git are real executables and stay as they are.
 * resolveLocal (test seam) resolves a package id from cwd, NODE_PATH included.
 */
export function resolveCommand(cmd, { platform = process.platform, env = process.env, cwd = process.cwd(), execPath = process.execPath, resolveLocal = requireFrom } = {}) {
  if (platform !== 'win32') return cmd;
  const [head, ...rest] = cmd;
  if (head === 'npm' && rest[0] === 'test') return [execPath, NPM_TEST, ...rest.slice(1)];
  if (head === 'npx' && rest[0] === 'vitest') {
    return [execPath, join(dirname(createRequire(import.meta.url).resolve('vitest/package.json')), 'vitest.mjs'), ...rest.slice(1)];
  }
  if (head === 'codex') return [execPath, codexEntry({ env, cwd, execPath, resolveLocal }), ...rest];
  return cmd;
}

/** Signals that, sent to the wrapper, take the child's group down with it. */
const FORWARDED = ['SIGTERM', 'SIGINT', 'SIGHUP'];
const SIGKILL_AFTER_MS = 300;

/** Sends sig to the child's process group (POSIX) or the child's tree (Windows). */
function signalTree(child, sig) {
  if (process.platform === 'win32') { killTree(child); return; }
  try { process.kill(-child.pid, sig); } catch { try { child.kill(sig); } catch { /* gone */ } }
}

/**
 * Runs [cmd..., ...args] without a shell (each argument reaches the child unchanged), stdin closed, in its own process group.
 * Callers pass Windows shims through resolveCommand first. spawnImpl is a test seam.
 * On timeout the whole tree is killed. A descendant that keeps the pipes open cannot hold the result: it resolves
 * CLOSE_GRACE_MS after the child exits or is killed. While it runs, SIGTERM, SIGINT or SIGHUP to this process sends
 * SIGTERM to the child's group, SIGKILL after SIGKILL_AFTER_MS, and exits with 128+signal.
 * Resolves { code, signal, stdout, stderr, all, timedOut, error } (code is 1 when killed by a signal); never rejects.
 */
export function run(cmd, args, { env = process.env, timeoutMs = 0, spawnImpl = spawn } = {}) {
  return new Promise((done) => {
    const child = spawnImpl(cmd[0], [...cmd.slice(1), ...args], {
      env, stdio: ['ignore', 'pipe', 'pipe'], shell: false, windowsHide: true, detached: process.platform !== 'win32',
    });
    let stdout = '';
    let stderr = '';
    let all = '';
    let timedOut = false;
    let exitCode = null;
    let exitSignal = null;
    let settled = false;
    let grace = null;
    child.stdout.on('data', (d) => { stdout += d; all += d; });
    child.stderr.on('data', (d) => { stderr += d; all += d; });
    let interrupted = 0;
    const exitInterrupted = () => { signalTree(child, 'SIGKILL'); process.exit(interrupted); };
    const finish = (code, error = null) => {
      if (settled) return;
      settled = true;
      // Interrupted: the child going away is not a result; the wrapper leaves with 128+signal.
      if (interrupted) exitInterrupted();
      if (timer) clearTimeout(timer);
      if (grace) clearTimeout(grace);
      for (const [sig, h] of handlers) process.removeListener(sig, h);
      child.stdout.destroy();
      child.stderr.destroy();
      done({ code, signal: exitSignal, stdout, stderr, all, timedOut, error });
    };
    const handlers = FORWARDED.map((sig) => [sig, () => {
      if (interrupted) return;
      interrupted = 128 + (constants.signals[sig] ?? 15);
      signalTree(child, 'SIGTERM');
      setTimeout(exitInterrupted, SIGKILL_AFTER_MS);
    }]);
    for (const [sig, h] of handlers) process.on(sig, h);
    const startGrace = () => { if (!grace) grace = setTimeout(() => finish(exitCode ?? 1), CLOSE_GRACE_MS); };
    const timer = timeoutMs ? setTimeout(() => { timedOut = true; killTree(child); startGrace(); }, timeoutMs) : null;
    child.on('error', (e) => finish(127, e.message));
    child.on('exit', (code, sig) => { exitCode = sig ? 1 : (code ?? 1); exitSignal = sig; startGrace(); });
    child.on('close', (code, sig) => finish(exitCode ?? (sig ? 1 : (code ?? 1))));
  });
}

/** Flag parsing: --name value, --flag (boolean when next is another flag or absent), --name a b c for listed multi flags. */
export function parseArgs(argv, multi = []) {
  const out = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (!a.startsWith('--')) continue;
    const key = a.slice(2);
    if (multi.includes(key)) {
      const vals = [];
      while (i + 1 < argv.length && !argv[i + 1].startsWith('--')) vals.push(argv[++i]);
      out[key] = vals;
    } else if (i + 1 < argv.length && !argv[i + 1].startsWith('--')) out[key] = argv[++i];
    else out[key] = true;
  }
  return out;
}

export const stripAnsi = (s) => s.replace(/\u001b\[[0-9;?]*[ -/]*[@-~]/g, '');
export const firstLine = (s) => (s || '').trim().split(/\r?\n/).find((l) => l.trim()) ?? '';
export const isMain = (url) => Boolean(process.argv[1]) && url === pathToFileURL(resolve(process.argv[1])).href;
