import { readdirSync, readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';

const WHY_FIELDS = ['because', 'supersedes', 'caught_by', 'evidence', 'used_by'];

function ledgerLine(ledgerDir, id) {
  try {
    for (const d of readdirSync(ledgerDir, { withFileTypes: true })) {
      const f = join(ledgerDir, d.name, `${id}.md`);
      if (d.isDirectory() && existsSync(f)) {
        const body = readFileSync(f, 'utf8').replace(/\r\n/g, '\n').replace(/^---\n[\s\S]*?\n---\n?/, '');
        return body.split('\n').map(s => s.trim()).find(Boolean) ?? '';
      }
    }
  } catch { /* unreadable ledger */ }
  return null;
}

export function whyPage(brain, project, pageId, { ledgerDir } = {}) {
  const find = (proj, id) => brain.pages.find(p => p.project === proj && p.id === id);
  const root = find(project, pageId);
  if (!root) return null;
  const out = [`${root.id} (${root.fm.title ?? ''})`];
  const seen = new Set([`${root.project}/${root.id}`]);
  const walk = (page, depth) => {
    const pad = '  '.repeat(depth);
    for (const field of WHY_FIELDS) {
      const raw = page.fm[field];
      const targets = Array.isArray(raw) ? raw : raw ? [raw] : [];
      for (const t of targets) {
        if (typeof t !== 'string') { out.push(`${pad}${field} -> ${JSON.stringify(t)} (bad link)`); continue; }
        if (t.startsWith('ledger:')) {
          const line = ledgerDir ? ledgerLine(ledgerDir, t.slice(7)) : null;
          out.push(`${pad}${field} -> ${t}${line ? ` (${line})` : ''}`);
          continue;
        }
        if (/^(path|url):/.test(t)) { out.push(`${pad}${field} -> ${t}`); continue; }
        const target = find(page.project, t) ?? find('shared', t);
        if (!target) { out.push(`${pad}${field} -> ${t} (missing)`); continue; }
        const q = `${target.project}/${target.id}`;
        if (seen.has(q)) { out.push(`${pad}${field} -> ${target.id} (seen)`); continue; }
        seen.add(q);
        out.push(`${pad}${field} -> ${target.id} (${target.fm.title ?? ''})`);
        walk(target, depth + 1);
      }
    }
  };
  walk(root, 1);
  return out;
}

const strVals =fm => Object.values(fm).filter(v => typeof v === 'string').join(' ').toLowerCase();

export function queryBrain(brain, words, { project, k = 8 } = {}) {
  const ws = [...new Set((words || []).map(w => String(w).toLowerCase()).filter(w => w.length >= 3))];
  if (!ws.length) return [];
  const hits = [];
  for (const page of brain.pages) {
    if (project && page.project !== project) continue;
    const title = String(page.fm.title ?? '').toLowerCase();
    const fm = strVals(page.fm);
    const body = page.body.toLowerCase();
    let score = 0;
    for (const w of ws) {
      if (title.includes(w)) score += 3;
      if (fm.includes(w)) score += 2;
      if (body.includes(w)) score += 1;
    }
    if (score > 0) hits.push({ page, score });
  }
  const qid = p => `${p.project}/${p.id}`;
  hits.sort((a, b) => b.score - a.score || (qid(a.page) < qid(b.page) ? -1 : 1));
  return hits.slice(0, k);
}

const SHOW_FIELDS = ['type', 'title', 'status', 'decided_by', 'date', 'quote', 'source', 'because', 'supersedes'];

// Resolve qualified (project/type/slug), type/slug, or bare slug: in the project, then shared.
export function findPage(brain, project, id) {
  const parts = String(id).split('/');
  if (parts.length === 3) return brain.pages.find(p => p.project === parts[0] && p.id === `${parts[1]}/${parts[2]}`) ?? null;
  const match = parts.length === 2 ? (p => p.id === id) : (p => p.id.endsWith(`/${id}`));
  for (const proj of [project, 'shared']) {
    if (!proj) continue;
    const hit = brain.pages.find(p => p.project === proj && match(p));
    if (hit) return hit;
  }
  return null;
}

export function showPage(brain, project, id) {
  const page = findPage(brain, project, id);
  if (!page) return null;
  const head = [`${page.project}/${page.id}`];
  const order = [...SHOW_FIELDS, ...Object.keys(page.fm).filter(k => !SHOW_FIELDS.includes(k))];
  for (const f of order) {
    const v = page.fm[f];
    if (v === undefined || v === '' || (Array.isArray(v) && !v.length)) continue;
    head.push(`${f}: ${Array.isArray(v) ? v.join(', ') : v}`);
  }
  return { page, text: `${head.join('\n')}\n---\n${page.body.trim()}\n` };
}
