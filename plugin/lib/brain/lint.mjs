import { inboundCounts } from './maint.mjs';

const qid = p => `${p.project}/${p.id}`;
const has = v => v !== undefined && v !== null && v !== '' && !(Array.isArray(v) && v.length === 0);
const EXEMPT = ['product', 'roadmap', 'person', 'objective'];

// Read-only. Lists pages whose recheck_by is past, that are superseded, or that nothing links to.
export function lintBrain(brain, { today } = {}) {
  const inbound = inboundCounts(brain);
  const out = [];
  for (const p of brain.pages) {
    const page = qid(p);
    const rb = p.fm.recheck_by;
    if (typeof rb === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(rb) && today && rb < today) {
      out.push({ kind: 'overdue', page, msg: `recheck_by ${rb} is before ${today}` });
    }
    if (p.fm.status === 'superseded' || has(p.fm.superseded_by)) {
      out.push({ kind: 'superseded', page, msg: has(p.fm.superseded_by) ? `superseded by ${p.fm.superseded_by}` : 'status superseded' });
    }
    if (!EXEMPT.includes(p.type) && inbound.get(page) === 0) {
      out.push({ kind: 'orphan', page, msg: 'no page links here' });
    }
  }
  return out;
}
