// Work repos (any remote owned by anyone but the owner) do not feed the brain.
import { spawnSync } from 'node:child_process';

// The wall is off unless BRAIN_HOME_OWNER names the owner whose repositories may feed the brain.
export const HOME_OWNER = (process.env.BRAIN_HOME_OWNER || '').toLowerCase();

// Owner in a remote URL, or null for a local path (no host, so no owner).
export function originOwner(url) {
  const u = String(url ?? '').trim();
  if (!u.includes(':') || /^(\/|\.|~|file:)/i.test(u) || /^[a-z]:[\\/]/i.test(u)) return null;
  const m = /[/:]([^/:]+)\/[^/]+?\/?$/.exec(u.replace(/\.git\/?$/, ''));
  return m ? m[1] : null;
}

// Owners of every remote in dir: { owners } ([] when dir is not a git repo or has no remote),
// or { error } when git fails inside a repo. GIT_DIR from the caller must not redirect the check.
function remoteOwners(dir) {
  const env = { ...process.env };
  delete env.GIT_DIR;
  delete env.GIT_WORK_TREE;
  const r = spawnSync('git', ['-C', dir, 'remote', '-v'], { encoding: 'utf8', env });
  if (r.status !== 0) {
    if (/not a git repository/i.test(r.stderr ?? '')) return { owners: [] };
    return { error: (r.error?.message ?? r.stderr ?? '').trim().split('\n')[0] || `git exit ${r.status}` };
  }
  const owners = r.stdout.split('\n').map(l => originOwner(l.split(/\s+/)[1])).filter(Boolean);
  return { owners: [...new Set(owners)] };
}

// First remote owner in dir that is not the owner, else null.
export function workRepoOwner(dir) {
  if (!HOME_OWNER) return null;
  return remoteOwners(dir).owners?.find(o => o.toLowerCase() !== HOME_OWNER) ?? null;
}

// A refusal message when dir is a work repo or git cannot tell, else null.
export function workRepoWall(dir) {
  if (!HOME_OWNER) return null;
  const r = remoteOwners(dir);
  if (r.error) return `cannot tell whether this is a work repo (${r.error}): brain writes refused; tell the owner instead`;
  const owner = r.owners.find(o => o.toLowerCase() !== HOME_OWNER);
  return owner ? `work repo (remote owner ${owner}): brain writes refused; tell the owner instead` : null;
}
