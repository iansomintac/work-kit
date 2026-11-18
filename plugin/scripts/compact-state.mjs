#!/usr/bin/env node
// PreCompact writes .kit/progress.md (step, done check, last 5 actions, next action) and SessionStart with source
// "compact" injects it back as additionalContext, so a compaction keeps the thread.
// Step and done check come from .kit/step.json ({step, doneCmd, next?}); the actions are read from the transcript.
// Always exits 0 and prints nothing except the injection.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { projectRoot } from './hook-core.mjs';

export const PROGRESS = '.kit/progress.md';
const clip = (s, n) => (String(s).length > n ? `${String(s).slice(0, n - 1)}…` : String(s));

function describe(name, input) {
  const i = input || {};
  const arg = i.file_path || i.command || i.pattern || i.description || i.prompt || i.path || '';
  return clip(`${name} ${String(arg).replace(/\s+/g, ' ').trim()}`.trim(), 160);
}

export function lastActions(transcript, n = 5) {
  const out = [];
  for (const line of String(transcript).split(/\r?\n/)) {
    if (!line.includes('tool_use')) continue;
    let e;
    try { e = JSON.parse(line); } catch { continue; }
    if (e.type !== 'assistant' || !Array.isArray(e.message && e.message.content)) continue;
    for (const c of e.message.content) if (c && c.type === 'tool_use') out.push(describe(c.name, c.input));
  }
  return out.slice(-n);
}

export function buildProgress({ step, doneCmd, actions, next }) {
  return [
    '# Progress (written before compaction)', '',
    `Step: ${step || 'unknown'}`,
    `Done check: ${doneCmd || 'unknown'}`,
    'Last actions:', ...(actions.length ? actions.map((a) => `- ${a}`) : ['- none recorded']),
    `Next action: ${next || 'read the step and the last actions, then continue'}`, '',
  ].join('\n');
}

function main() {
  let input;
  try { input = JSON.parse(readFileSync(0, 'utf8')); } catch { return; }
  const root = projectRoot(process.env, input.cwd || process.cwd());
  const file = join(root, PROGRESS);
  if (input.hook_event_name === 'PreCompact') {
    let s = {};
    try { s = JSON.parse(readFileSync(join(root, '.kit/step.json'), 'utf8')) || {}; } catch { /* no step file */ }
    let t = '';
    try { t = readFileSync(input.transcript_path, 'utf8'); } catch { /* no transcript */ }
    try {
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(file, buildProgress({ step: s.step, doneCmd: s.doneCmd, actions: lastActions(t, 5), next: s.next }));
    } catch { /* never block a compaction */ }
    return;
  }
  if (input.hook_event_name === 'SessionStart' && input.source === 'compact') {
    let text;
    try { text = readFileSync(file, 'utf8'); } catch { return; }
    process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: 'SessionStart', additionalContext: text } }));
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) main();
