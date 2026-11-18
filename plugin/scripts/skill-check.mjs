#!/usr/bin/env node
// PreToolUse hook. Refuses a product edit
// (Edit/Write/MultiEdit under src/, service/, shared/) unless this session's transcript shows the Skill tool invoked with
// test-driven-development, and refuses mcp__github__create_pull_request unless it also shows verification-before-completion.
// Docs-only and tools/pm edits pass; a PR whose changed files are all outside the product paths passes. Fails open on bad input.
import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const TDD = 'test-driven-development';
const VBC = 'verification-before-completion';
const PRODUCT_RE = /\.(py|[cm]?[jt]sx?|go|rs|java|rb|c|cc|cpp|h|cs|php|swift|kt)$/;
const slash = (s) => String(s || '').replace(/\\/g, '/');

/** Names of skills invoked in the transcript: Skill tool calls, or a typed /slash command. */
export function skillsInvoked(text) {
  const out = new Set();
  const add = (n) => { if (n) out.add(String(n).replace(/^.*:/, '').replace(/^\//, '')); };
  for (const line of String(text || '').split(/\r?\n/)) {
    if (!line.trim()) continue;
    let e; try { e = JSON.parse(line); } catch { continue; }
    const content = e && e.message && e.message.content;
    if (e.type === 'assistant' && Array.isArray(content)) {
      for (const c of content) if (c && c.type === 'tool_use' && c.name === 'Skill' && c.input) add(c.input.skill);
    } else if (e.type === 'user') {
      const t = typeof content === 'string' ? content : Array.isArray(content) ? content.map((c) => (c && c.text) || '').join('\n') : '';
      for (const m of t.matchAll(/<command-name>\s*([^<\s]+)\s*<\/command-name>/g)) add(m[1]);
    }
  }
  return out;
}

/** Path relative to the repo (or worktree) root. */
function rel(p, cwd) {
  let s = slash(p);
  const wt = s.match(/\.claude\/worktrees\/[^/]+\/(.*)$/);
  if (wt) return wt[1];
  const c = slash(cwd).replace(/\/$/, '');
  if (c && s.startsWith(c + '/')) s = s.slice(c.length + 1);
  return s.replace(/^\/+/, '');
}

/** True when the path is product code (src/, service/, shared/ at the repo root). */
export function isProductPath(p, cwd = '') {
  return PRODUCT_RE.test(rel(p, cwd));
}

const refuse = (missing, what) => ({
  hookSpecificOutput: {
    hookEventName: 'PreToolUse',
    permissionDecision: 'deny',
    permissionDecisionReason: `Skill check: ${what} needs ${missing.join(' and ')} loaded first in this session. Call the Skill tool: ${missing.map((m) => `load ${m}`).join(', ')}, then retry.`,
  },
});

/** The hook output (an object) or null to allow. changed = repo-relative files a PR carries, or null if unknown. */
export function decide(input, skills, changed) {
  const name = input && input.tool_name;
  const ti = (input && input.tool_input) || {};
  if (['Edit', 'Write', 'MultiEdit'].includes(name)) {
    if (!isProductPath(ti.file_path, input.cwd)) return null;
    return skills.has(TDD) ? null : refuse([TDD], 'editing product code');
  }
  if (name === 'mcp__github__create_pull_request') {
    if (Array.isArray(changed) && !changed.some((f) => PRODUCT_RE.test(slash(f)))) return null;
    const missing = [TDD, VBC].filter((s) => !skills.has(s));
    return missing.length ? refuse(missing, 'opening a pull request') : null;
  }
  return null;
}

function changedFiles(cwd) {
  try {
    return execFileSync('git', ['diff', '--name-only', 'origin/master...HEAD'], { cwd: cwd || undefined, encoding: 'utf8', timeout: 5000 }).split('\n').filter(Boolean);
  } catch { return null; }
}

function main() {
  let input;
  try { input = JSON.parse(readFileSync(0, 'utf8')); } catch { return; }
  if (!input) return;
  let text = '';
  try { text = readFileSync(input.transcript_path, 'utf8'); } catch { return; }
  const changed = Array.isArray(input.__changed) ? input.__changed
    : input.tool_name === 'mcp__github__create_pull_request' ? changedFiles(input.cwd) : null;
  const out = decide(input, skillsInvoked(text), changed);
  if (out) process.stdout.write(JSON.stringify(out));
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  try { main(); } catch { /* never trap a session */ }
}
