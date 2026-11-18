#!/usr/bin/env node
// SubagentStop hook: a helper is a context firewall, so its reply must be a short summary. Blocks (once) a reply over
// 15 non-blank lines, or one that looks like a pasted log (over 30 lines, or 5+ timestamps), with the reason
// "summarize in 10 lines; logs to a file". A subagent already turned back (stop_hook_active) passes, so it cannot loop.
// Reads the final reply from last_assistant_message. Always exits 0.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

export const MAX_LINES = 15;
export const LOG_LINES = 30;
export const LOG_STAMPS = 5;
const STAMP_RE = /\b\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}|\b\d{1,2}:\d{2}:\d{2}\b/g;

// -> the reason to block, or null
export function check(message) {
  const lines = String(message || '').split(/\r?\n/).filter((l) => l.trim());
  const stamps = (String(message || '').match(STAMP_RE) || []).length;
  if (lines.length > LOG_LINES || stamps >= LOG_STAMPS) {
    return `Your reply looks like a pasted log (${lines.length} lines, ${stamps} timestamps): summarize in 10 lines; logs to a file, and give the path.`;
  }
  if (lines.length > MAX_LINES) return `Your reply is ${lines.length} lines: summarize in 10 lines; logs to a file.`;
  return null;
}

function main() {
  let input;
  try { input = JSON.parse(readFileSync(0, 'utf8')); } catch { return; }
  if (input.stop_hook_active === true) return;
  const reason = check(input.last_assistant_message);
  if (reason) process.stdout.write(JSON.stringify({ decision: 'block', reason }));
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) main();
