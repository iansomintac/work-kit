import { mistakeChecks } from './checklist.mjs';

const STOP = new Set('the,a,an,to,of,add,fix,for,and,in,on'.split(','));
const words = s => String(s).toLowerCase().split(/[^a-z0-9]+/).filter(w => w && !STOP.has(w));
const csv = s => String(s).split(',').map(x => x.trim()).filter(Boolean);

// step <id> | <status> | deps: <ids or -> | <title> | done: <done_when> | kw: <words>
export function parseRoadmap(body) {
  const steps = [];
  for (const line of String(body).replace(/\r/g, '').split('\n')) {
    const m = /^\s*step\s+(\S+)\s*\|(.*)$/.exec(line);
    if (!m) continue;
    const parts = m[2].split('|').map(s => s.trim());
    const strip = (s, key) => (s || '').replace(new RegExp(`^${key}:\\s*`), '').trim();
    const deps = strip(parts[1], 'deps');
    const [status = '', commit = ''] = (parts[0] || '').split(/\s+/);
    steps.push({
      id: m[1],
      status,
      commit,
      deps: deps === '-' || deps === '' ? [] : csv(deps),
      title: parts[2] || '',
      done: strip(parts[3], 'done'),
      kw: csv(strip(parts[4], 'kw')),
    });
  }
  return steps;
}

// Rewrite step <id> to `done <sha>`; throws on unknown step, already done, or a bad sha.
export function markDone(body, id, sha) {
  if (!/^[0-9a-f]{7,40}$/.test(String(sha))) throw new Error(`bad commit ${sha}`);
  const lines = String(body).split('\n');
  for (let i = 0; i < lines.length; i++) {
    const m = /^(\s*step\s+)(\S+)(\s*\|\s*)([^|]*?)(\s*\|.*)$/s.exec(lines[i]);
    if (!m || m[2] !== String(id)) continue;
    if (m[4].trim().split(/\s+/)[0] === 'done') throw new Error(`step ${id} already done`);
    lines[i] = `${m[1]}${m[2]}${m[3]}done ${sha}${m[5]}`;
    return lines.join('\n');
  }
  throw new Error(`no step ${id}`);
}

export function currentStep(steps) {
  const doing = steps.find(s => s.status === 'doing');
  if (doing) return doing;
  const done = new Set(steps.filter(s => s.status === 'done').map(s => s.id));
  return steps.find(s => s.status === 'todo' && s.deps.every(d => done.has(d))) ?? null;
}

export function waitsOn(steps, step) {
  const byId = new Map(steps.map(s => [s.id, s]));
  const seen = new Set();
  const walk = id => {
    const s = byId.get(id);
    if (seen.has(id)) return;
    seen.add(id);
    if (!s) return;
    s.deps.forEach(walk);
  };
  step.deps.forEach(walk);
  const open = steps.filter(s => seen.has(s.id) && s.status !== 'done').map(s => s.id);
  const missing = [...seen].filter(id => !byId.has(id)).map(id => `${id} (missing)`);
  return [...open, ...missing];
}

const asList = v => (v === undefined || v === '' ? [] : Array.isArray(v) ? v : [v]);

export function gateTask(brain, project, task, { ledger, areas } = {}) {
  const road = brain.pages.find(p => p.project === project && p.type === 'roadmap');
  const empty = { step: null, waitsOn: [], decisions: [], research: [], unresolved: [], checks: [] };
  if (!road) return { verdict: 'no-roadmap', ...empty };
  const steps = parseRoadmap(road.body);
  const tw = new Set(words(task));
  let best = null;
  let bestScore = 0;
  for (const s of steps) {
    const sw = new Set(words(`${s.title} ${s.kw.join(' ')}`));
    let score = 0;
    for (const w of tw) if (sw.has(w)) score++;
    const kwHit = s.kw.some(k => { const kw = words(k); return kw.length && kw.every(w => tw.has(w)); });
    if (score < 2 && !kwHit) continue;
    if (score > bestScore || (score === bestScore && best && score > 0
      && String(s.id).localeCompare(String(best.id), undefined, { numeric: true }) < 0)) {
      best = s; bestScore = score;
    }
  }
  const unresolved = brain.pages
    .filter(p => p.project === project && p.type === 'unresolved'
      && words(`${p.fm.title || ''} ${p.body}`).some(w => tw.has(w)))
    .map(p => p.id);
  if (!best) return { verdict: 'off', ...empty, unresolved };

  const waits = waitsOn(steps, best);
  let verdict;
  if (best.status === 'done') verdict = 'done';
  else if (best.status === 'paused') verdict = 'paused';
  else if (best.status === 'dropped') verdict = 'dropped';
  else if ((best.status === 'doing' || best.status === 'todo') && !waits.length) verdict = 'next';
  else verdict = 'not-next';

  const decisions = brain.pages
    .filter(p => p.project === project && p.type === 'decision' && p.fm.status === 'active' && asList(p.fm.steps).includes(best.id))
    .map(p => p.id);
  const research = brain.pages
    .filter(p => p.project === project && p.type === 'research' && asList(p.fm.used_by).some(u => decisions.includes(u)))
    .map(p => p.id);
  const rules = brain.pages
    .filter(p => (p.project === project || p.project === 'shared') && p.type === 'rule'
      && asList(p.fm.applies_to).some(a => a === best.id || a === 'all'));
  const specific = r => (asList(r.fm.applies_to).includes(best.id) ? 0 : 1);
  const ordered = [...rules].sort((a, b) => specific(a) - specific(b));
  const areaList = [...new Set(ordered.map(r => r.fm.area).filter(Boolean))];
  const shown = ordered.slice(0, 3);
  const checks = [
    ...shown.map(r => r.fm.check),
    ...(ledger ? mistakeChecks(ledger, areas, areaList, 3).map(m => `${m.caught_by} [${m.id}]`) : []),
  ];
  return { verdict, step: best, waitsOn: waits, decisions, research, unresolved, checks };
}
