#!/usr/bin/env node
// Is commit signing healthy right now? Once, five or six workers ran full suites at once, the container's
// signing service failed with "too many open files", nothing could be saved, and workers retried about a dozen times.
// Usage: node tools/pm/commit-health.mjs [--json]    makes a throwaway git repo in the temp folder, commits one file
//   with the user's normal git config (so signing runs as in a real commit), deletes the repo, prints one plain line
//   (plus an `open files: N in use of M` line when /proc/sys/fs/file-nr is readable).
//        node tools/pm/commit-health.mjs --hook     PostToolUse hook on Bash: reads the hook JSON on stdin; when a
//   git commit/merge/rebase/cherry-pick shows a signing failure it adds context telling the session to check once
//   and not retry; otherwise prints nothing.
// Exit: 0 signing works (and always in --hook mode); 1 signing fails. Never throws in --hook mode.
// Test seams: COMMIT_HEALTH_GIT_ARGS (extra git arguments put before `commit`, split on spaces, e.g.
//   `-c gpg.ssh.program=/path/fake-signer`), COMMIT_HEALTH_TIMEOUT_MS (default 20000), COMMIT_HEALTH_PROC (the /proc
//   folder to read, default /proc).
// Once, the cause was measured: the container's session runner (environment-manager) held 19999 of its own
//   20000 open files, nearly all open connections; the machine-wide count was nowhere near its limit. So the failure
//   line names the process closest to its own limit (measured once).
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const SIGN_FAIL = /failed to sign|error: gpg|signing failed|too many open files|code-sign|failed to write commit object/i;
// a signing failure as git prints it: a line that starts with error: or fatal: (not a commit message or a file's text)
const SIGN_LINE = /^\s*(error|fatal):.*(failed to sign|gpg failed|signing failed|too many open files|failed to write commit object)/i;
const COMMIT_CMDS = new Set(['commit', 'merge', 'rebase', 'cherry-pick', 'am', 'revert']);
const GIT_OPT_WITH_ARG = new Set(['-c', '-C', '--git-dir', '--work-tree', '--namespace']);

// true when some command word in the shell text is `git [options] <commit-making subcommand>`
export function runsGitCommit(command) {
  for (const seg of String(command).split(/&&|\|\||[;&|\n]/)) {
    const t = seg.trim().split(/\s+/).filter(Boolean);
    while (t.length && /^[A-Za-z_][A-Za-z0-9_]*=/.test(t[0])) t.shift();
    if (t[0] !== 'git') continue;
    let i = 1;
    while (i < t.length && t[i].startsWith('-')) i += GIT_OPT_WITH_ARG.has(t[i]) ? 2 : 1;
    if (COMMIT_CMDS.has(t[i])) return true;
  }
  return false;
}

export function openFiles() {
  try {
    const [used, , max] = readFileSync('/proc/sys/fs/file-nr', 'utf8').trim().split(/\s+/);
    return `open files: ${used} in use of ${max}`;
  } catch { return null; }
}

// the process holding the most open files against its own "Max open files" soft limit, or null when none can be read
export function fdHog(procRoot = '/proc') {
  let best = null;
  let pids;
  try { pids = readdirSync(procRoot).filter((n) => /^\d+$/.test(n)); } catch { return null; }
  for (const pid of pids) {
    try {
      const d = `${procRoot}/${pid}`;
      const m = /^Max open files\s+(\d+)/m.exec(readFileSync(`${d}/limits`, 'utf8'));
      if (!m) continue;
      const limit = Number(m[1]);
      const used = readdirSync(`${d}/fd`).length;
      const prog = readFileSync(`${d}/cmdline`, 'utf8').split('\0')[0];
      const name = (prog ? prog.split('/').pop() : '') || readFileSync(`${d}/comm`, 'utf8').trim();
      if (limit > 0 && (!best || used / limit > best.used / best.limit)) best = { pid: Number(pid), name, used, limit };
    } catch { /* a process that ended or is not ours to read */ }
  }
  return best;
}

export function hogLine(h) {
  // the leak wording only when the runner is nearly full (measured 19999 of 20000 once); else name it plainly
  return h.name === 'environment-manager' && h.used >= 0.9 * h.limit
    ? `the container's environment-manager holds ${h.used} of its ${h.limit} open files (a platform connection leak); only a fresh container fixes it: push what is committed and stop`
    : `${h.name} (pid ${h.pid}) holds ${h.used} of its ${h.limit} open files`;
}

export function firstUsefulLine(text) {
  const lines = String(text).split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  return lines.find((l) => SIGN_FAIL.test(l)) || lines.find((l) => /^(error|fatal)/i.test(l)) || lines[0] || 'no error text';
}

export function check(env = process.env) {
  const timeout = Number(env.COMMIT_HEALTH_TIMEOUT_MS) || 20000;
  const extra = (env.COMMIT_HEALTH_GIT_ARGS || '').split(/\s+/).filter(Boolean);
  const dir = mkdtempSync(join(tmpdir(), 'commit-health-'));
  const git = (args) => spawnSync('git', [...extra, ...args], { cwd: dir, encoding: 'utf8', timeout, env });
  const start = Date.now();
  try {
    let r = git(['init', '-q']);
    if (r.status !== 0) return { ok: false, ms: Date.now() - start, setup: true, error: firstUsefulLine(`${r.stderr || ''}${r.error ? r.error.message : ''}`) };
    {
      writeFileSync(join(dir, 'probe.txt'), 'probe\n');
      git(['add', 'probe.txt']);
      r = git(['-c', 'user.name=commit-health', '-c', 'user.email=commit-health@localhost', 'commit', '-q', '-m', 'commit-health probe']);
    }
    const ms = Date.now() - start;
    if (r.status === 0) return { ok: true, ms };
    const text = `${r.stderr || ''}\n${r.stdout || ''}${r.error ? `\n${r.error.message}` : ''}`;
    return { ok: false, ms, error: r.error && r.error.code === 'ETIMEDOUT' ? `signing did not answer within ${timeout / 1000} s` : firstUsefulLine(text), outOfFiles: /too many open files|EMFILE/i.test(text) };
  } finally { rmSync(dir, { recursive: true, force: true }); }
}

export function line(res, hog = null) {
  if (res.ok) return `commit signing works (${res.ms} ms)`;
  if (res.setup) return `commit check could not set up the test repo (this is not a signing failure): ${res.error}`;
  return `commit signing is FAILING: ${res.error}${res.outOfFiles ? `; ${hog ? hogLine(hog) : 'some process may be at its open-file limit (could not read /proc to say which)'}` : ''}. `
    + 'Stop committing and retrying: push what is already committed, write your report saying signing failed, and end your turn.';
}

export const HOOK_MESSAGE = 'Commit signing failed just now. Run `node "${CLAUDE_PLUGIN_ROOT}/scripts/commit-health.mjs"` once. If it also fails, stop: do not retry the commit; '
  + 'push what is already committed, write your report saying signing failed, and end your turn.';

export function hookOutput(input) {
  const command = input && input.tool_input && input.tool_input.command;
  if (typeof command !== 'string' || !runsGitCommit(command)) return '';
  const event = input.hook_event_name === 'PostToolUseFailure' ? 'PostToolUseFailure' : 'PostToolUse';
  // failure event: the error text; success event: a string response, or an object's stderr and stdout (stdout too, for
  // `git commit ... 2>&1 | tail`, which hides the exit code and moves the error there; only error:/fatal: lines count)
  const r = event === 'PostToolUseFailure' ? input.error : input.tool_response;
  const text = typeof r === 'string' ? r : r && typeof r === 'object'
    ? [r.stderr, r.stdout].filter((s) => typeof s === 'string').join('\n') : '';
  if (!text.split(/\r?\n/).some((l) => SIGN_LINE.test(l))) return '';
  return JSON.stringify({ hookSpecificOutput: { hookEventName: event, additionalContext: HOOK_MESSAGE } });
}

function main() {
  if (process.argv.includes('--hook')) {
    try { process.stdout.write(hookOutput(JSON.parse(readFileSync(0, 'utf8')))); } catch { /* a fault prints nothing */ }
    return;
  }
  const res = check();
  const files = openFiles();
  const hog = fdHog(process.env.COMMIT_HEALTH_PROC || '/proc');
  if (process.argv.includes('--json')) console.log(JSON.stringify({ ...res, openFiles: files, fdHog: hog, message: line(res, hog) }));
  else console.log(line(res, hog));
  if (files) console.log(files);
  if (hog) console.log(`most open files against its limit: ${hog.name} (pid ${hog.pid}) holds ${hog.used} of ${hog.limit}`);
  process.exitCode = res.ok ? 0 : 1;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  try { main(); } catch (e) { if (!process.argv.includes('--hook')) { console.log(`commit signing check could not run: ${e.message}`); process.exitCode = 1; } }
}
