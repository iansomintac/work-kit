import { readdirSync, readFileSync, existsSync, realpathSync, statSync } from 'node:fs';
import { join, resolve, relative, isAbsolute } from 'node:path';
import { TYPES, CAPS, REQUIRED, ENUMS, LINK_FIELDS } from './schema.mjs';

import { parseRoadmap } from './roadmap.mjs';

const DATE_FIELDS = ['date', 'verified', 'recheck_by'];
const DAY = 86400000;

const missing = v => v === undefined || v === '';

function realDate(s) {
  if (typeof s !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const d = new Date(`${s}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
}

// Enum fields that apply to a page type: [field, allowed values].
function enumsFor(type) {
  const out = [];
  if (type === 'decision') out.push(['decided_by', ENUMS.decided_by], ['status', ENUMS.status]);
  if (type === 'objective') out.push(['status', ENUMS.objectiveStatus]);
  if (type === 'research') out.push(['confidence', ENUMS.confidence]);
  return out;
}

const asList = v => (v === undefined || v === '' ? [] : Array.isArray(v) ? v : [v]);

function ledgerHas(ledgerDir, id) {
  if (!ledgerDir || !existsSync(ledgerDir)) return false;
  try {
    for (const d of readdirSync(ledgerDir, { withFileTypes: true })) {
      if (d.isDirectory() && existsSync(join(ledgerDir, d.name, `${id}.md`))) return true;
    }
  } catch { /* unreadable ledger counts as missing */ }
  return false;
}

const squash = s => String(s).replace(/\r/g, '').split('\n')
  .map(l => l.replace(/^\s*>\s?/, '')).join(' ').replace(/\s+/g, ' ').trim();

// Returns '' if the quote is found, else an error message.
function checkQuote(source, quote, roots) {
  const m = /^(mem|path):(.+)$/.exec(source);
  if (!m) return '';
  const root = m[1] === 'mem' ? roots.memRoot : roots.quotesRoot;
  if (!root) return '';
  const base = resolve(root);
  const file = resolve(base, m[2]);
  const inside = f => { const r = relative(base, f); return r !== '' && !r.startsWith('..') && !isAbsolute(r); };
  if (!inside(file)) return `quote source outside root ${source}`;
  if (!existsSync(file)) return `quote source missing ${source}`;
  try {
    const rb = realpathSync(base);
    const rr = relative(rb, realpathSync(file));
    if (rr.startsWith('..') || isAbsolute(rr)) return `quote source outside root ${source}`;
    if (!statSync(file).isFile()) return `quote source not a file ${source}`;
  } catch { return `quote source unreadable ${source}`; }
  const text = squash(readFileSync(file, 'utf8'));
  return text.includes(squash(quote)) ? '' : `quote not found in ${source}`;
}

export function checkBrain(brain, opts = {}) {
  const today = opts.today;
  const out = [];
  const superseded = new Set();
  for (const q of brain.pages) {
    if (q.type !== 'decision') continue;
    for (const ref of asList(q.fm.supersedes)) {
      const local = brain.pages.some(x => x.project === q.project && x.id === ref);
      superseded.add(`${local ? q.project : 'shared'}/${ref}`);
    }
  }
  const titles = new Map();
  for (const p of brain.pages) {
    const label = `${p.project}/${p.id}`;
    const add = (level, msg) => out.push({ level, page: label, msg });
    const err = msg => add('error', msg);
    const fm = p.fm;

    if (fm.type !== undefined && fm.type !== '' && fm.type !== p.type) err(`type ${fm.type} does not match folder ${p.type}`);
    if (!TYPES.includes(p.type)) { err(`unknown type ${p.type}`); continue; }

    for (const k of [...REQUIRED.all, ...(REQUIRED[p.type] || [])]) {
      if (missing(fm[k])) err(`missing ${k}`);
    }

    for (const k of DATE_FIELDS) {
      if (!missing(fm[k]) && !realDate(fm[k])) err(`bad date ${k}: ${fm[k]}`);
    }
    if (!missing(fm.checked) && typeof fm.checked !== 'boolean') err(`bad boolean checked: ${fm.checked}`);
    for (const [k, allowed] of enumsFor(p.type)) {
      if (!missing(fm[k]) && !allowed.includes(fm[k])) err(`bad value ${k}: ${fm[k]}`);
    }

    const quoteOk = typeof fm.quote === 'string' && fm.quote.trim() !== '';
    if (p.type === 'decision' && fm.decided_by === 'owner' && !quoteOk) err('missing quote');

    for (const k of LINK_FIELDS) {
      for (const v of asList(fm[k])) {
        if (typeof v !== 'string') { err(`bad link ${k}: ${JSON.stringify(v)}`); continue; }
        if (/^(path|url):/.test(v)) continue;
        const ok = v.startsWith('ledger:')
          ? ledgerHas(opts.ledgerDir, v.slice(7))
          : brain.pages.some(q => (q.project === p.project || q.project === 'shared') && q.id === v);
        if (!ok) err(`dead link ${k} -> ${v}`);
      }
    }

    if (p.type === 'decision') {
      if (fm.status === 'superseded' && !superseded.has(`${p.project}/${p.id}`) && missing(fm.superseded_by)) err('superseded without pointer');
      if (!missing(fm.title)) {
        const key = `${p.project}/${String(fm.title).toLowerCase()}`;
        if (titles.has(key)) err(`duplicate title (also ${titles.get(key)})`);
        else titles.set(key, p.id);
      }
    }

    if (p.type === 'decision' || p.type === 'objective') {
      if (!missing(fm.source) && quoteOk) {
        const q = checkQuote(String(fm.source), fm.quote, opts);
        if (q) err(q);
      }
    }

    if (p.type === 'objective') {
      if (!/^Not doing:/mi.test(p.body)) err('missing not-doing');
      if (fm.checked === true && (!realDate(fm.approved_on) || !String(fm.approved_quote ?? '').trim())) err('checked without approval');
    }

    if (p.type === 'roadmap') {
      const steps = parseRoadmap(p.body);
      const ids = new Set();
      for (const s of steps) {
        if (ids.has(s.id)) err('duplicate step id');
        ids.add(s.id);
        if (!ENUMS.roadmapStatus.includes(s.status)) err(`bad value status: ${s.status}`);
      }
      for (const s of steps) {
        for (const d of s.deps) if (!ids.has(d)) err(`unknown dep ${d}`);
      }
      const byId = new Map(steps.map(s => [s.id, s]));
      const state = new Map();
      const visit = id => {
        if (state.get(id) === 1) return true;
        if (state.get(id) === 2 || !byId.has(id)) return false;
        state.set(id, 1);
        const hit = byId.get(id).deps.some(visit);
        state.set(id, 2);
        return hit;
      };
      if (steps.some(s => visit(s.id))) err('roadmap cycle');
    }

    const bytes = Buffer.byteLength(p.body);
    if (bytes > CAPS[p.type]) err(`over cap (${bytes} > ${CAPS[p.type]})`);

    if (p.type === 'research' && realDate(fm.recheck_by) && today && fm.recheck_by < today) {
      err(`stale: recheck_by ${fm.recheck_by} is before ${today}`);
    } else if (realDate(fm.recheck_by) && today && fm.recheck_by < today) {
      add('warn', `stale: recheck_by ${fm.recheck_by} is before ${today}`);
    }

    if (realDate(fm.verified) && today && realDate(today)) {
      const age = (Date.parse(`${today}T00:00:00Z`) - Date.parse(`${fm.verified}T00:00:00Z`)) / DAY;
      if (age > 90) add('warn', `verified ${fm.verified} is ${Math.floor(age)} days old`);
    }
  }
  const active = brain.pages.filter(p => p.type === 'objective' && p.fm.status === 'active' && p.fm.kind !== 'plumbing').length;
  if (active > 3) out.push({ level: 'error', page: 'shared', msg: `${active} active objectives (limit 3)` });
  return out;
}
