import { CAPS, LINK_FIELDS } from './schema.mjs';

const asList = v => (v === undefined || v === '' ? [] : Array.isArray(v) ? v : [v]);
const qid = p => `${p.project}/${p.id}`;
const DAY = 86400000;
const dayNum = s => {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(s ?? ''));
  return m ? Date.UTC(+m[1], +m[2] - 1, +m[3]) / DAY : NaN;
};
const ageDays = (today, d) => dayNum(today) - dayNum(d);

// Read-only. unused = not in any usage line within `days` AND verified older than `days`.
export function distill(brain, usage, { today, days = 30 } = {}) {
  const used = new Set();
  for (const u of usage) {
    const age = ageDays(today, u.ts);
    if (Number.isNaN(age) || age > days) continue;
    for (const id of u.pages || []) used.add(id);
  }
  const out = { unused: [], overCap: [], keep: [] };
  for (const p of brain.pages) {
    const id = qid(p);
    if (p.type === 'unresolved') { out.keep.push(id); continue; }
    if (Buffer.byteLength(p.body, 'utf8') > (CAPS[p.type] ?? Infinity)) out.overCap.push(id);
    if (!used.has(id) && ageDays(today, p.fm.verified) > days) out.unused.push(id);
  }
  return out;
}

export function inboundCounts(brain) {
  const inbound = new Map(brain.pages.map(p => [qid(p), 0]));
  for (const p of brain.pages) {
    for (const k of LINK_FIELDS) {
      for (const v of asList(p.fm[k])) {
        if (typeof v !== 'string' || /^(path|url|ledger):/.test(v)) continue;
        const t = brain.pages.find(q => (q.project === p.project || q.project === 'shared') && q.id === v);
        if (t) inbound.set(qid(t), inbound.get(qid(t)) + 1);
      }
    }
  }
  return inbound;
}

export function report(brain, { today } = {}) {
  const counts = {};
  for (const p of brain.pages) counts[p.type] = (counts[p.type] || 0) + 1;
  const inbound = inboundCounts(brain);
  const top = [...inbound].filter(([, n]) => n > 0).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, 5);
  const orphans = brain.pages
    .filter(p => !['product', 'roadmap', 'person'].includes(p.type) && inbound.get(qid(p)) === 0)
    .map(qid);
  const stale = brain.pages.filter(p => ageDays(today, p.fm.verified) > 90).map(qid);
  return [
    'counts:',
    ...Object.keys(counts).sort().map(t => `  ${t}: ${counts[t]}`),
    `most linked: ${top.map(([id, n]) => `${id} (${n})`).join(', ')}`,
    `orphans: ${orphans.join(', ')}`,
    `stale: ${stale.join(', ')}`,
  ];
}

export function usageLine(data, now = Date.now()) {
  if (!data || typeof data !== 'object') return null;
  const w = (label, x) => {
    if (!x || typeof x.used_percentage !== 'number') return `${label} n/a`;
    const r = Number(x.resets_at);
    // resets_at may be epoch seconds or an ISO string
    const d = Number.isFinite(r) ? new Date(r < 1e12 ? r * 1000 : r) : new Date(x.resets_at);
    const when = Number.isNaN(d.getTime()) ? 'unknown' : d.toLocaleString([], { weekday: 'short', hour: '2-digit', minute: '2-digit' });
    return `${label} ${Math.round(x.used_percentage)}% (resets ${when})`;
  };
  const upd = Date.parse(data.updated);
  const ago = Number.isNaN(upd) ? 'unknown' : `${Math.max(0, Math.round((now - upd) / 60000))}m ago`;
  return `${w('5h', data.five_hour)} | ${w('7d', data.seven_day)} | updated ${ago}`;
}
