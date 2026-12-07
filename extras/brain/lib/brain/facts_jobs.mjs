// Read-only reader for the background-jobs folder. Opens files for reading only.
import { readdirSync, readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';

const str = v => (typeof v === 'string' ? v : null);

function lastActivityOf(file, fallback) {
  if (!existsSync(file)) return fallback;
  let last = null;
  try {
    for (const line of readFileSync(file, 'utf8').split('\n')) {
      if (!line.trim()) continue;
      try { const at = JSON.parse(line)?.at; if (typeof at === 'string') last = at; } catch { /* skip bad line */ }
    }
  } catch { return fallback; }
  return last ?? fallback;
}

function readOne(dir, folder) {
  const stateFile = join(dir, folder, 'state.json');
  if (!existsSync(stateFile)) return { id: folder, error: 'state.json missing' };
  let s;
  try { s = JSON.parse(readFileSync(stateFile, 'utf8')); } catch (e) { return { id: folder, error: `state.json not JSON: ${e.message}` }; }
  if (!s || typeof s !== 'object' || Array.isArray(s)) return { id: folder, error: 'state.json is not an object' };
  if (typeof s.state !== 'string') return { id: folder, error: 'state.json has no string state' };
  const updatedAt = str(s.updatedAt);
  const prs = (Array.isArray(s.children) ? s.children : [])
    .filter(c => c && c.kind === 'pr' && typeof c.href === 'string')
    .map(c => ({ href: c.href }));
  return {
    id: str(s.daemonShort) || folder,
    sessionId: str(s.sessionId), name: str(s.name), state: s.state, detail: str(s.detail),
    needs: str(s.needs), intent: str(s.intent), cwd: str(s.cwd),
    createdAt: str(s.createdAt), updatedAt,
    lastActivity: lastActivityOf(join(dir, folder, 'timeline.jsonl'), updatedAt),
    tokens: typeof s.tokens === 'number' ? s.tokens : null,
    prs,
  };
}

export function readJobs(jobsDir) {
  let folders;
  try { folders = readdirSync(jobsDir, { withFileTypes: true }).filter(d => d.isDirectory()).map(d => d.name); } catch { return []; }
  return folders.map(f => readOne(jobsDir, f))
    .sort((a, b) => String(a.createdAt ?? '').localeCompare(String(b.createdAt ?? '')));
}
