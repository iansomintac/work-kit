#!/usr/bin/env node
// PostToolUse hook on Edit|Write: after a code file changes, run `npm run test:related -- <file>` under a time cap
// (EDIT_TESTS_TIMEOUT_MS, default 60 s) and, if it fails, hand the last 20 lines back as additionalContext so the agent
// sees the break at once. Silent for non-code files, passes, timeouts and faults; always exits 0.
import { existsSync, readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { projectRoot, hasScript } from './hook-core.mjs';

export const DEFAULT_TIMEOUT_MS = 60000;
const CODE_RE = /\.[cm]?[jt]sx?$/;

export function isCodeFile(p) {
  if (typeof p !== 'string' || !p) return false;
  const q = p.replace(/\\/g, '/');
  return CODE_RE.test(q) && !/(^|\/)node_modules\//.test(q);
}

export const tailLines = (text, n = 20) => String(text).trimEnd().split(/\r?\n/).slice(-n).join('\n');

function main() {
  let input;
  try { input = JSON.parse(readFileSync(0, 'utf8')); } catch { return; }
  const file = input.tool_input && input.tool_input.file_path;
  if (!isCodeFile(file) || !existsSync(file)) return;
  const root = projectRoot(process.env, input.cwd || process.cwd());
  if (!hasScript(root, 'test:related')) return;
  const ms = /^[0-9]+$/.test(process.env.EDIT_TESTS_TIMEOUT_MS || '') ? +process.env.EDIT_TESTS_TIMEOUT_MS : DEFAULT_TIMEOUT_MS;
  const rel = relative(root, file) || file;
  const r = spawnSync('npm', ['run', '--silent', 'test:related', '--', '--passWithNoTests', rel], { cwd: root, encoding: 'utf8', timeout: ms, maxBuffer: 8 << 20 });
  if (r.error || r.status === 0) return;
  const ctx = `Tests related to ${rel} FAIL after your edit (last 20 lines of \`npm run test:related -- ${rel}\`):\n${tailLines((r.stdout || '') + (r.stderr || ''), 20)}`;
  process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: 'PostToolUse', additionalContext: ctx } }));
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) main();
