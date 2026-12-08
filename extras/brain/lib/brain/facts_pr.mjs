// Read-only PR state via `gh pr view --json state`. Any failure gives 'unknown'; never throws.
import { spawnSync } from 'node:child_process';

const defaultRun = (args) => {
  const r = spawnSync('gh', args, { encoding: 'utf8' });
  return { code: r.status === null ? -1 : r.status, stdout: r.stdout || '' };
};

export function repoOf(href) {
  const m = /^https?:\/\/[^/]+\/([^/]+\/[^/]+)\/pull\/(\d+)/.exec(String(href));
  return m ? { repo: m[1], number: m[2] } : null;
}

export function prState(pr, { run = defaultRun } = {}) {
  try {
    const r = repoOf(pr && pr.href);
    if (!r) return 'unknown';
    const out = run(['pr', 'view', r.number, '--repo', r.repo, '--json', 'state']);
    if (!out || out.code !== 0) return 'unknown';
    const s = JSON.parse(out.stdout).state;
    return s === 'MERGED' || s === 'OPEN' || s === 'CLOSED' ? s : 'unknown';
  } catch {
    return 'unknown';
  }
}
