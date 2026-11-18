#!/usr/bin/env node
// PostToolUse hook: a soft, once-per-session reminder to delegate. When a session's context passes the nudge line
// (150k; CLAUDE_DELEGATE_NUDGE_AT overrides) and it has made fewer than MIN_AGENT_CALLS Agent (subagent) calls, it
// adds context saying that every session, worker or lead, hands reads, builds and reviews to fresh subagents and
// keeps only summaries. It never blocks and always exits 0.
// Cheap on every tool call: a session already looked at has a marker file and exits at once; otherwise only the
// transcript's tail is read for the token count, and the whole transcript is scanned once, past the line.
// Context tokens are counted as session-stop.mjs counts them (input + cache creation + cache read of the last
// assistant usage). A copy of studio-harness plugin/scripts/cloud_delegate_nudge.mjs: change it there first.
import { closeSync, existsSync, fstatSync, mkdirSync, openSync, readFileSync, readSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const DEFAULT_NUDGE_AT = 150000;
export const MIN_AGENT_CALLS = 3;
const TAIL_BYTES = 1 << 20;

export function nudgeAtFrom(env) {
  const s = env.CLAUDE_DELEGATE_NUDGE_AT;
  return typeof s === 'string' && /^[0-9]+$/.test(s) && Number(s) > 0 ? Number(s) : DEFAULT_NUDGE_AT;
}

// the last assistant usage in the text, as input + cache creation + cache read; 0 when there is none
export function lastContextTokens(text) {
  const lines = String(text).split(/\r?\n/);
  for (let i = lines.length - 1; i >= 0; i--) {
    if (!lines[i].includes('"usage"')) continue;
    let e;
    try { e = JSON.parse(lines[i]); } catch { continue; }
    const u = e && e.type === 'assistant' && e.message && e.message.usage;
    if (u) return (+u.input_tokens || 0) + (+u.cache_creation_input_tokens || 0) + (+u.cache_read_input_tokens || 0);
  }
  return 0;
}

// Agent (or the older Task) tool calls: a structural "name":"Agent" only, since one inside a string is escaped
export function agentCalls(text) {
  return (String(text).match(/"type":\s*"tool_use",[^{}]*?"name":\s*"(?:Agent|Task)"/g) || []).length;
}

function readTail(path) {
  const fd = openSync(path, 'r');
  try {
    const size = fstatSync(fd).size;
    const len = Math.min(size, TAIL_BYTES);
    const buf = Buffer.alloc(len);
    readSync(fd, buf, 0, len, size - len);
    return { text: buf.toString('utf8'), whole: len === size };
  } finally { closeSync(fd); }
}

export function message(tokens, calls) {
  const k = (n) => `${Math.round(n / 1000)}k`;
  return `Delegate check: context is ${k(tokens)} tokens and this session has made ${calls} subagent (Agent) call${calls === 1 ? '' : 's'}. `
    + 'Every session, worker or lead, hands reads, builds and reviews to fresh subagents and keeps only their ~10-line summaries '
    + '(CLAUDE.md, Token discipline). Send the next read, build or review to a fresh subagent. '
    + 'Past 400k (CLAUDE_STOP_AT_TOKENS), hand off at the end of the current task. This reminder appears once per session.';
}

function main() {
  let input;
  try { input = JSON.parse(readFileSync(0, 'utf8')); } catch { return; }
  if (!input || typeof input.transcript_path !== 'string') return;
  const dir = process.env.DELEGATE_NUDGE_DIR || join(tmpdir(), 'claude-delegate-nudge');
  if (typeof input.session_id !== 'string' || !input.session_id) return;
  const mark = join(dir, `${input.session_id.replace(/[^A-Za-z0-9_-]/g, '_')}.done`);
  if (existsSync(mark)) return;
  let tail;
  try { tail = readTail(input.transcript_path); } catch { return; }
  let tokens = lastContextTokens(tail.text);
  let full = tail.whole ? tail.text : null;
  const whole = () => { if (full === null) full = readFileSync(input.transcript_path, 'utf8'); return full; };
  try { if (!tokens && !tail.whole) tokens = lastContextTokens(whole()); } catch { return; }
  if (tokens < nudgeAtFrom(process.env)) return;
  let calls;
  try { calls = agentCalls(whole()); } catch { return; }
  // past the line the session is looked at once, nudged or not: calls only grow, so the answer cannot change
  // 'wx' makes the marker the lock: of two tool calls finishing together only one creates it and may nudge
  try { mkdirSync(dir, { recursive: true }); writeFileSync(mark, `${tokens} ${calls}\n`, { flag: 'wx' }); } catch { return; }
  if (calls >= MIN_AGENT_CALLS) return;
  process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: 'PostToolUse', additionalContext: message(tokens, calls) } }));
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  try { main(); } catch { /* never block a tool call */ }
}
