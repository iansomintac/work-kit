// Read-only facts for one objective card: ledger, specs, defects, branches, PRs.
// Paths are plain relative paths under repoRoot; an absolute path or one that escapes repoRoot is
// treated as missing and never read. Every git call starts with --no-optional-locks.
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { isAbsolute, relative, resolve } from 'node:path';
import { prState } from './facts_pr.mjs';

const defaultGit = (args, cwd) => {
  const r = spawnSync('git', args, { cwd, encoding: 'utf8', env: { ...process.env, GIT_OPTIONAL_LOCKS: '0' } });
  return { code: r.status === null ? -1 : r.status, stdout: r.stdout || '' };
};
const defaultGh = (args) => {
  const r = spawnSync('gh', args, { encoding: 'utf8' });
  return { code: r.status === null ? -1 : r.status, stdout: r.stdout || '' };
};

const list = v => (Array.isArray(v) ? v : v === undefined || v === null || v === '' ? [] : [v]).map(String).filter(Boolean);

// Absolute path of rel under root, or null when rel is absolute or escapes root.
function inside(root, rel) {
  if (isAbsolute(rel) || /^[a-zA-Z]:/.test(rel) || rel.split(/[\\/]/).includes('..')) return null;
  const full = resolve(root, rel);
  const r = relative(resolve(root), full);
  return r === '' || r.startsWith('..') || isAbsolute(r) ? null : full;
}
const isFile = p => { try { return statSync(p).isFile(); } catch { return false; } };

export function objectiveFacts(page, { brain, repoRoot, gitRun = defaultGit, ghRun = defaultGh } = {}) {
  const fm = (page && page.fm) || {};
  const git = (...args) => { const r = gitRun(['--no-optional-locks', ...args], repoRoot) || {}; return { code: r.code, stdout: r.stdout || '' }; };

  const lp = list(fm.ledger)[0];
  const ledger = { path: lp ?? null, exists: false, lastLine: null };
  const lfull = lp ? inside(repoRoot, lp) : null;
  if (lfull && isFile(lfull)) {
    ledger.exists = true;
    try {
      const lines = readFileSync(lfull, 'utf8').split(/\r?\n/).filter(l => l.trim());
      ledger.lastLine = lines.length ? lines[lines.length - 1].trim() : null;
    } catch { ledger.exists = false; }
  }

  const specs = list(fm.specs).map(path => {
    const full = inside(repoRoot, path);
    return { path, exists: !!full && existsSync(full) };
  });

  const pages = (brain && brain.pages) || [];
  const defects = list(fm.defects).map(id => ({ id, exists: pages.some(p => p.id === id || `${p.project}/${p.id}` === id) }));

  let base;
  const baseOf = () => (base !== undefined ? base
    : (base = ['origin/main', 'origin/master', 'main', 'master'].find(c => git('rev-parse', '--verify', '--quiet', `${c}^{commit}`).code === 0) ?? null));
  const branches = list(fm.branches).map(name => {
    if (name.startsWith('-') || git('rev-parse', '--verify', '--quiet', `${name}^{commit}`).code !== 0) return { name, exists: false, merged: null };
    const b = baseOf();
    if (!b) return { name, exists: true, merged: null };
    const r = git('merge-base', '--is-ancestor', name, b);
    return { name, exists: true, merged: r.code === 0 ? 'ancestor' : r.code === 1 ? 'no' : null };
  });

  const prs = list(fm.prs).map(href => ({ href, state: prState({ href }, { run: ghRun }) }));
  return { ledger, specs, defects, branches, prs };
}
