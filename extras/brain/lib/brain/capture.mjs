// plugin/lib/brain/capture.mjs: find ledger records new on this branch and the brain pages that cover them.
import { spawnSync } from 'node:child_process';
import { basename, dirname, join, resolve } from 'node:path';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { resolveLedgerRoot, loadLedger } from '../ledger.mjs';

export const MIN_SHARED = 3;
export const MIN_FRACTION = 0.25;
const DIRS = ['rulings', 'defects', 'gotchas'];

// Same resolver the ledger writer uses; the session's cwd is never consulted.
export function captureRoot(explicit) { return resolveLedgerRoot(explicit); }

function git(root, args) {
  const r = spawnSync('git', ['-C', root, ...args], { encoding: 'utf8' });
  return r.status === 0 ? r.stdout : null;
}

const lines = s => (s ?? '').split(/\r?\n/).filter(Boolean);

// Current branch name from the gitdir's HEAD file (no spawn). Follows a worktree's `.git` file.
// null when detached or when no repository is found above root.
function headBranch(root) {
  let dir = resolve(root);
  for (;;) {
    const dot = join(dir, '.git');
    if (existsSync(dot)) {
      let gitdir = dot;
      if (statSync(dot).isFile()) {
        const m = /^gitdir:\s*(.+?)\s*$/m.exec(readFileSync(dot, 'utf8'));
        if (!m) return null;
        gitdir = resolve(dir, m[1]);
      }
      const m = /^ref:\s*refs\/heads\/(.+?)\s*$/.exec(readFileSync(join(gitdir, 'HEAD'), 'utf8'));
      return m ? m[1] : null;
    }
    const up = dirname(dir);
    if (up === dir) return null;
    dir = up;
  }
}

// At most two git spawns: merge-base (also fails on a missing base ref), then ls-tree of the
// ledger dirs at the merge-base. New = .md files on disk now that were not in that tree.
export function newLedgerRecords(root, { base = 'main' } = {}) {
  try {
    const branch = headBranch(root);
    if (branch === null || branch === base) return [];
    const mb = git(root, ['merge-base', base, 'HEAD']);
    if (mb === null) return [];
    const specs = DIRS.map(d => `ledger/${d}`);
    const before = new Set(lines(git(root, ['ls-tree', '-r', '--name-only', mb.trim(), '--', ...specs])));
    const added = new Set();
    for (const spec of specs) {
      let names = [];
      try { names = readdirSync(join(root, spec)); } catch { /* dir absent */ }
      for (const n of names) if (!before.has(`${spec}/${n}`)) added.add(`${spec}/${n}`);
    }
    const wanted = [...added].filter(p => p.endsWith('.md')).map(p => basename(p, '.md'));
    if (!wanted.length) return [];
    const ledger = loadLedger(root);
    const out = [];
    for (const r of ledger.records) {
      if (!wanted.includes(r.id) || !DIRS.includes(`${r.type}s`)) continue;
      const slug = r.id.replace(/^\d{4}-\d{2}-\d{2}-/, '').replace(/-/g, ' ');
      const text = [slug, r.fm.evidence ?? '', r.body ?? ''].join('\n');
      out.push({ id: r.id, type: r.type, path: `ledger/${r.type}s/${r.id}.md`, text });
    }
    return out;
  } catch {
    return [];
  }
}

const STOP = new Set(`that this with from have will should must rule ruling decision defect gotcha session brain page ledger fixed
  the and for are was were been being has had does did not but its their they them then than when what which while where who whom
  into onto over under also only just more most some such very can could would might may each both any all our out use used using
  about after before because there these those here your you his her him she`.split(/\s+/).filter(Boolean));

const tokens = text => new Set((String(text).toLowerCase().match(/[a-z0-9]{4,}/g) ?? []).filter(w => !STOP.has(w)));

export function matchPage(brain, record, { projects }) {
  const rt = tokens(record.text);
  if (!rt.size) return null;
  let best = null;
  for (const p of brain.pages) {
    if (!projects.includes(p.project)) continue;
    const head = tokens(`${p.slug.replace(/-/g, ' ')} ${p.fm.title ?? ''}`);
    const all = tokens(`${p.slug.replace(/-/g, ' ')} ${p.fm.title ?? ''} ${p.body}`);
    const shared = [...rt].filter(w => all.has(w));
    if (shared.length < MIN_SHARED || shared.length / rt.size < MIN_FRACTION) continue;
    if (!shared.some(w => head.has(w))) continue;
    const ref = `${p.project}/${p.id}`;
    if (!best || shared.length > best.score || (shared.length === best.score && ref < best.ref)) {
      best = { score: shared.length, project: p.project, id: p.id, ref };
    }
  }
  return best && { project: best.project, id: best.id, ref: best.ref };
}

export function unlinkedRecords(brain, records) {
  const hay = brain.pages.map(p => `${JSON.stringify(p.fm)}\n${p.body}`).join('\n');
  // Ids are [a-z0-9-] (plugin/lib/record.mjs ID_RE), so ledger:<id> must not run on into more id characters.
  const cites = r => new RegExp(`ledger:${r.id.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![a-z0-9-])`).test(hay);
  return records.filter(r => !cites(r) && !hay.includes(`path:ledger/${r.type}s/${r.id}.md`));
}

// One line per unlinked record: update the matched page, or propose a new one.
export function captureLines(brain, records, { project }) {
  return unlinkedRecords(brain, records).map(r => {
    const hit = matchPage(brain, r, { projects: [project, 'shared'] });
    if (hit) return `update ${hit.ref} (ledger:${r.id})`;
    const type = r.type === 'ruling' ? 'decision' : 'rule';
    const slug = r.id.replace(/^\d{4}-\d{2}-\d{2}-/, '');
    return `brain add ${type} ${slug} --project ${project}   # ledger:${r.id}`;
  });
}
