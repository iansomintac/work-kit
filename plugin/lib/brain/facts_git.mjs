// Read-only git facts about one folder. Every git call starts with --no-optional-locks;
// only read-only subcommands are used. Fails closed: when status or HEAD cannot be read,
// dirty/merged/ignored are null and error is set. The only fs calls are existsSync/lstatSync/realpathSync.
import { spawnSync } from 'node:child_process';
import { existsSync, lstatSync, realpathSync } from 'node:fs';
import { resolve } from 'node:path';

const defaultRun = (args, cwd) => {
  const r = spawnSync('git', args, { cwd, encoding: 'utf8', env: { ...process.env, GIT_OPTIONAL_LOCKS: '0' } });
  return { code: r.status === null ? -1 : r.status, stdout: r.stdout || '', stderr: r.stderr || '' };
};

const norm = s => s.split(String.fromCharCode(92)).join('/').toLowerCase();
const real = p => { try { return norm(realpathSync.native(p)); } catch { return norm(resolve(p)); } };

export function gitFacts(folder, { base, run = defaultRun } = {}) {
  if (!existsSync(folder)) return { folder, exists: false };
  const git = (...args) => {
    const r = run(['--no-optional-locks', ...args], folder) || {};
    return { code: r.code, stdout: r.stdout || '', stderr: r.stderr || '' };
  };
  const out = { folder, exists: true, error: null, branch: null, dirty: null, ignored: null, hasUpstream: false, unpushed: null, merged: null, locked: false, linked: false, junction: false };

  const status = git('status', '--porcelain');
  const head = git('rev-parse', 'HEAD');
  const bad = status.code !== 0 ? status : head.code !== 0 ? head : null;
  if (bad) {
    out.error = (bad.stderr || '').split('\n').find(l => l.trim()) || `exit ${bad.code}`;
    return out;
  }
  out.dirty = status.stdout.trim().length > 0;

  const br = git('rev-parse', '--abbrev-ref', 'HEAD');
  out.branch = br.code === 0 ? br.stdout.trim() : null;

  const ign = git('status', '--ignored', '--porcelain');
  out.ignored = ign.code === 0
    ? ign.stdout.split('\n').filter(l => l.startsWith('!!') && l.slice(3).trim().replace(/^"|"$/g, '').replace(/\/$/, '') !== 'node_modules').length
    : null;

  const up = git('rev-parse', '@{u}');
  out.hasUpstream = up.code === 0;
  if (out.hasUpstream) {
    const n = git('rev-list', '--count', '@{u}..HEAD');
    out.unpushed = n.code === 0 ? Number(n.stdout.trim()) : null;
  }

  let b = base;
  if (!b) b = ['origin/main', 'origin/master', 'main', 'master'].find(c => git('rev-parse', '--verify', c).code === 0);
  if (b) {
    if (git('merge-base', '--is-ancestor', 'HEAD', b).code === 0) out.merged = 'ancestor';
    else {
      const mb = git('merge-base', b, 'HEAD');
      const files = mb.code === 0 ? git('-c', 'core.quotepath=off', 'diff', '--name-only', '--no-renames', '-z', mb.stdout.trim(), 'HEAD') : null;
      const list = files && files.code === 0 ? files.stdout.split(String.fromCharCode(0)).filter(Boolean) : [];
      out.merged = list.length > 0 && git('--literal-pathspecs', 'diff', '--quiet', 'HEAD', b, '--', ...list).code === 0 ? 'content' : 'no';
    }
  }

  const wl = git('worktree', 'list', '--porcelain');
  if (wl.code === 0) {
    const me = real(folder);
    for (const entry of wl.stdout.split(/\r?\n\r?\n/)) {
      const lines = entry.split(/\r?\n/);
      const w = lines.find(l => l.startsWith('worktree '));
      if (w && real(w.slice(9)) === me) out.locked = lines.some(l => l === 'locked' || l.startsWith('locked '));
    }
  }

  const gd = git('rev-parse', '--git-dir');
  const gc = git('rev-parse', '--git-common-dir');
  if (gd.code === 0 && gc.code === 0) {
    out.linked = real(resolve(folder, gd.stdout.trim())) !== real(resolve(folder, gc.stdout.trim()));
    // git < 2.31 prints no 'locked' line in the porcelain list; the lock is the file <gitdir>/locked.
    if (out.linked && existsSync(resolve(folder, gd.stdout.trim(), 'locked'))) out.locked = true;
  }

  try { out.junction = lstatSync(resolve(folder, 'node_modules')).isSymbolicLink(); } catch { out.junction = false; }
  return out;
}
