import { parseRoadmap, currentStep, waitsOn } from './roadmap.mjs';
import { mistakeChecks } from './checklist.mjs';
import { matchObjective } from './triage.mjs';

const asList = v => (v === undefined || v === '' ? [] : Array.isArray(v) ? v : [v]);
const one = s => String(s ?? '').replace(/\s+/g, ' ').trim();
const q = p => `${p.project}/${p.id}`;

export function contextFor(brain, project, { ledger, areas, cmd, max = 60, maxChars = 6000, session, jobs = [], dailyDue = false } = {}) {
  const mine = project ? brain.pages.filter(p => p.project === project) : [];
  if (project && !mine.length) return { lines: [`no brain for project ${project}`], pages: [] };

  const secs = []; // { name, rows: [{ text, page }] }
  const sec = name => secs.push({ name, rows: [] });
  const add = (text, page = null) => secs[secs.length - 1].rows.push({ text, page: page ? q(page) : null });

  const product = mine.find(p => p.type === 'product');
  sec('PRODUCT');
  if (product) add(one(product.fm.summary), product);

  const road = mine.find(p => p.type === 'roadmap');
  const steps = road ? parseRoadmap(road.body) : [];
  const cur = currentStep(steps);
  sec('NEXT');
  if (cur) {
    const w = waitsOn(steps, cur);
    add(`step ${cur.id}: ${cur.title}; waits on ${w.length ? w.join(',') : 'nothing'}; done when: ${cur.done}`, road);
  }

  const active = mine.filter(p => p.type === 'decision' && p.fm.status === 'active');
  const forStep = cur ? active.filter(p => asList(p.fm.steps).includes(cur.id)) : [];
  const newest = [...active].sort((a, b) => String(b.fm.date).localeCompare(String(a.fm.date)));
  sec('DECISIONS');
  for (const d of (forStep.length ? forStep : newest).slice(0, 6)) {
    const quote = one(d.fm.quote).slice(0, 100);
    add(`${d.fm.title} - "${quote}"`, d);
  }

  const objectives = brain.pages.filter(p => p.type === 'objective' && (p.project === project || p.project === 'shared'));
  sec('OBJECTIVE');
  if (session && objectives.length) {
    const me = { id: session.id, sessionId: session.id, cwd: session.cwd };
    const o = matchObjective(me, objectives);
    if (o) {
      add(`objective: ${one(o.fm.title)} (${one(o.fm.status)})`, o);
      const nd = /^Not doing:(.*)$/mi.exec(o.body);
      if (nd) add(`not doing: ${one(nd[1]).slice(0, 200)}`, o);
      const same = jobs.filter(j => !j.error && j.id !== session.id && j.sessionId !== session.id && matchObjective(j, objectives) === o);
      for (const j of same.slice(0, 5)) add(`same ground: ${one(j.name || j.id)} (${one(j.state)})`);
      if (same.length > 5) add(`+${same.length - 5} more same ground`);
    } else add('not on any objective, recorded for the PM');
    if (dailyDue) add('daily list due: ask the PM or run brain daily');
  }

  const rules = project ? brain.pages
    .filter(p => p.type === 'rule' && (p.project === project || p.project === 'shared'))
    .slice(0, 5) : [];
  sec('RULES');
  for (const r of rules) add(`${r.fm.title}: ${one(r.fm.check)}`, r);

  const areaList = [...new Set(rules.map(r => r.fm.area).filter(Boolean))];
  sec('CHECKS');
  if (ledger) for (const m of mistakeChecks(ledger, areas, areaList, 3)) add(`${m.caught_by} [${m.id}]`);

  sec('DO NOT REDO');
  for (const u of mine.filter(p => p.type === 'unresolved').slice(0, 4)) add(one(u.fm.title), u);

  const ask = ['ASK', `node "${cmd}" query <words> | show <page-id> | gate "<task>" | why <page>`];
  const text = () => [...secs.filter(x => x.rows.length).flatMap(x => [x.name, ...x.rows.map(r => r.text)]), ...ask];
  const fits = () => { const t = text(); return t.length <= max && t.join('\n').length <= maxChars; };
  // trim from the middle so ASK always survives: tail of DECISIONS, RULES, DO NOT REDO, then CHECKS, NEXT, PRODUCT
  for (const name of ['DECISIONS', 'RULES', 'DO NOT REDO', 'CHECKS', 'NEXT', 'PRODUCT', 'OBJECTIVE']) {
    const x = secs.find(y => y.name === name);
    while (x && x.rows.length && !fits()) x.rows.pop();
  }
  const kept = secs.filter(x => x.rows.length);
  return {
    lines: text(),
    pages: [...new Set(kept.flatMap(x => x.rows.map(r => r.page)).filter(Boolean))],
  };
}
