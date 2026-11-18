// Standalone hook helpers (Node built-ins only), shared by the PM hooks and the work kit. Moved unchanged from
// session-stop.mjs and create-session-gate.mjs, which re-export them.
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

export const DEFAULT_THRESHOLD = 400000;

export function thresholdFrom(env) {
  const s = env.CLAUDE_STOP_AT_TOKENS;
  return typeof s === 'string' && /^[0-9]+$/.test(s) && Number(s) > 0 ? Number(s) : DEFAULT_THRESHOLD;
}

export function projectRoot(env, cwd) {
  if (env.CLAUDE_PROJECT_DIR) return env.CLAUDE_PROJECT_DIR;
  try { return execFileSync('git', ['-C', cwd, 'rev-parse', '--show-toplevel'], { encoding: 'utf8', timeout: 3000 }).trim(); }
  catch { return cwd; }
}

/** Input + cache creation + cache read tokens of the last assistant usage in a JSONL transcript; 0 if none. */
export function contextTokensOf(transcriptText) {
  const entries = [];
  for (const line of String(transcriptText).split(/\r?\n/)) {
    if (!line.trim()) continue;
    try { const e = JSON.parse(line); if (e && typeof e === 'object') entries.push(e); } catch { /* skip */ }
  }
  for (let i = entries.length - 1; i >= 0; i--) {
    const u = entries[i].type === 'assistant' && entries[i].message && entries[i].message.usage;
    if (u) return (+u.input_tokens || 0) + (+u.cache_creation_input_tokens || 0) + (+u.cache_read_input_tokens || 0);
  }
  return 0;
}

/** The reason after a line "Opus because: <reason>" or "Fable because: <reason>" (bullet and markdown emphasis allowed), or null when absent or empty. */
export function opusReason(text) {
  const m = /^[ \t]*(?:[-*][ \t]+)?(?:\*\*|__)?(?:Opus|Fable) because:(?:\*\*|__)?[ \t]*(\S[^\n]*)$/im.exec(String(text || ''));
  return m ? m[1].trim() : null;
}

/** 'sonnet' | 'haiku' | 'opus' | 'other' (default, inherit, best, anything unknown) | 'none' (empty). Only the first two are settled. */
export function modelClass(name) {
  const m = String(name || '').trim().toLowerCase();
  if (!m) return 'none';
  if (m.includes('opus') || m.includes('fable')) return 'opus'; // Fable is treated exactly like Opus (by design)
  if (m.includes('sonnet')) return 'sonnet';
  if (m.includes('haiku')) return 'haiku';
  return 'other';
}

/** True when root/package.json has scripts[name]; false when the file is missing, unreadable or lacks it. */
export function hasScript(root, name) {
  try {
    const p = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
    return !!(p && p.scripts && typeof p.scripts[name] === 'string');
  } catch { return false; }
}

/** 'work-kit:checker' -> 'checker'. */
export function stripPluginPrefix(name) {
  const s = String(name || '');
  const i = s.lastIndexOf(':');
  return i < 0 ? s : s.slice(i + 1);
}
