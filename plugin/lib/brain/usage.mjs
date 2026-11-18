import { appendFileSync, readFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';

const file = root => join(root, '.usage.jsonl');

export function logUsage(root, { cmd, project, pages = [], ts, session }) {
  try {
    mkdirSync(root, { recursive: true });
    appendFileSync(file(root), JSON.stringify({ ts: ts ?? new Date().toISOString(), cmd, project, pages, ...(session ? { session } : {}) }) + '\n');
  } catch { /* logging must never break a command */ }
}

export function readUsage(root) {
  let text;
  try { text = readFileSync(file(root), 'utf8'); } catch { return []; }
  const out = [];
  for (const line of text.split('\n')) {
    if (!line.trim()) continue;
    try { out.push(JSON.parse(line)); } catch { /* skip bad line */ }
  }
  return out;
}
