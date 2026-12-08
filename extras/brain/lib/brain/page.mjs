import { readdirSync, readFileSync, statSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { TYPES } from './schema.mjs';

function scalar(raw) {
  const v = raw.trim();
  if (v.length >= 2 && v.startsWith('"') && v.endsWith('"')) return v.slice(1, -1);
  if (v === 'true') return true;
  if (v === 'false') return false;
  if (v.startsWith('[') && v.endsWith(']')) {
    const inner = v.slice(1, -1).trim();
    return inner === '' ? [] : inner.split(',').map(s => s.trim());
  }
  return v;
}

export function parsePage(text) {
  const src = String(text).replace(/\r\n/g, '\n');
  const m = /^---\n([\s\S]*?)\n---\n?([\s\S]*)$/.exec(src);
  if (!m) return { fm: {}, body: src };
  const fm = {};
  for (const line of m[1].split('\n')) {
    const i = line.indexOf(':');
    if (i < 1) continue;
    fm[line.slice(0, i).trim()] = scalar(line.slice(i + 1));
  }
  return { fm, body: m[2] };
}

function dirs(p) {
  return readdirSync(p).filter(n => !n.startsWith('.') && statSync(join(p, n)).isDirectory());
}

export function loadBrain(root) {
  const pages = [];
  if (!existsSync(root)) return { root, pages };
  for (const project of dirs(root)) {
    for (const type of dirs(join(root, project))) {
      if (!TYPES.includes(type)) continue;
      const dir = join(root, project, type);
      for (const f of readdirSync(dir)) {
        if (f.startsWith('.') || !f.endsWith('.md')) continue;
        const path = join(dir, f);
        const slug = f.slice(0, -3);
        const { fm, body } = parsePage(readFileSync(path, 'utf8'));
        pages.push({ id: `${type}/${slug}`, project, type, slug, path, fm, body });
      }
    }
  }
  return { root, pages };
}

const norm = s => String(s).toLowerCase().replace(/[\\/ ]/g, '-');

export function resolveProject(cwd, projectsJson) {
  const c = norm(cwd);
  for (const [slug, def] of Object.entries(projectsJson || {})) {
    for (const a of def?.aliases || []) {
      if (a && c.includes(norm(a))) return slug;
    }
  }
  return null;
}
