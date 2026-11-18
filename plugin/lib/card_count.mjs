import { readdirSync, statSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const FULL_H = ["YOU'RE DECIDING", 'MY PICK', 'HOW I KNOW', 'WHAT WOULD CHANGE MY PICK', 'RESEARCH BEHIND IT', 'CAN IT BE UNDONE', 'COST'];
const SHORT_H = ["YOU'RE DECIDING", 'MY PICK', 'HOW I KNOW', 'CAN IT BE UNDONE'];
const DAY = 86400000;

// A heading counts only at the start of a line (after spaces, a bullet, a hash or bold marks).
function hasHeading(t, h) {
  return new RegExp('^[ \\t]*(?:[-*>#]+[ \\t]*)?(?:\\*\\*|__)?' + h + "(?![A-Z'])", 'm').test(t); // headings hold no regex metacharacters
}

export function classify(text) {
  const t = String(text ?? '');
  if (FULL_H.every(h => hasHeading(t, h))) return 'full';
  if (SHORT_H.every(h => hasHeading(t, h))) return 'short';
  return 'plain';
}

function lines(path) {
  let raw;
  try { raw = readFileSync(path, 'utf8'); } catch (e) { if (e?.code === 'ENOENT') return []; throw e; }
  const out = [];
  for (const l of raw.split('\n')) {
    if (!l.trim()) continue;
    try { out.push(JSON.parse(l)); } catch { /* skip bad line */ }
  }
  return out;
}

function median(xs) {
  if (!xs.length) return 0;
  const s = [...xs].sort((a, b) => a - b); const m = s.length >> 1;
  return Math.round(s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2);
}

const orEmpty = (fn, empty) => { try { return fn(); } catch (e) { if (e?.code === 'ENOENT') return empty; throw e; } };

export function cardCount({ home, now = Date.now(), fs = {} }) {
  const rd = fs.readdirSync ?? readdirSync; const st = fs.statSync ?? statSync;
  const since = now - 7 * DAY;
  const root = join(home, '.claude', 'projects');
  const qs = []; // { session, text, ts }
  const calls = []; // { id, session, ts, len, questions }
  const refused = new Set();
  const seen = new Set();
  let dirs = [];
  dirs = orEmpty(() => rd(root, { withFileTypes: true }).filter(d => d.isDirectory()), []);
  for (const d of dirs) {
    let files = [];
    files = orEmpty(() => rd(join(root, d.name), { withFileTypes: true }).filter(f => f.isFile() && f.name.endsWith('.jsonl')), []);
    for (const f of files) {
      const p = join(root, d.name, f.name);
      const m = orEmpty(() => st(p).mtimeMs, null);
      if (m === null || m < since) continue;
      const session = f.name.slice(0, -'.jsonl'.length);
      for (const e of lines(p)) {
        const ts = Date.parse(e?.timestamp);
        if (!(ts >= since && ts <= now)) continue;
        const content = e?.message?.content;
        if (!Array.isArray(content)) continue;
        for (const b of content) {
          if (e?.type === 'user' && b?.type === 'tool_result' && b.is_error && b.tool_use_id != null) refused.add(b.tool_use_id);
          if (e?.type !== 'assistant' || b?.type !== 'tool_use' || b.name !== 'AskUserQuestion') continue;
          if (b.id != null) { if (seen.has(b.id)) continue; seen.add(b.id); }
          calls.push({ id: b.id, session, ts, len: JSON.stringify(b.input).length, questions: b.input?.questions ?? [] });
        }
      }
    }
  }
  const callLens = [];
  for (const c of calls) {
    if (c.id != null && refused.has(c.id)) continue;
    callLens.push(c.len);
    for (const q of c.questions) qs.push({ session: c.session, text: String(q?.question ?? ''), ts: c.ts });
  }
  const counts = { full: 0, short: 0, plain: 0 };
  for (const q of qs) counts[classify(q.text)]++;
  const rows = lines(join(home, '.claude', 'answered-for-owner.jsonl')).filter(r => !r.left).map(r => ({ ...r, used: false }));
  let auto = 0;
  for (const q of qs) {
    const r = rows.find(r => !r.used && r.session_id === q.session && r.question === q.text
      && (d => d >= 0 && d <= 60000)(Date.parse(r.time) - q.ts));
    if (r) { r.used = true; auto++; }
  }
  const total = qs.length;
  return {
    ...counts, total,
    share: total ? (counts.full + counts.short) / total : 0,
    medianChars: median(qs.map(q => q.text.length)),
    medianCallChars: median(callLens),
    auto, shown: total - auto,
  };
}

export function formatLine(r) {
  return `cards: ${r.full + r.short} of ${r.total} in card form (${Math.round(r.share * 100)}%), median ${r.medianChars} chars per question, ${r.medianCallChars} per call (spec measure), ${r.auto} auto-answered, ${r.shown} shown to the owner`;
}
