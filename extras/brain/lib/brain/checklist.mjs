// checklist.mjs: the ONE selector of "mistake checks" (ledger caught_by) shared by gate, context and the critic.

export function mistakeChecks(ledger, areas, areaList, limit = 10) {
  const names = areaList && areaList.length ? areaList : Object.keys(areas || {});
  const classes = new Set();
  for (const a of names) for (const c of (areas?.[a]?.classes ?? [])) classes.add(c);
  return ledger.records
    .filter(r => r.fm.status === 'active' && typeof r.fm.caught_by === 'string' && r.fm.caught_by.trim() && classes.has(r.fm.class))
    .sort((a, b) => (a.id < b.id ? 1 : a.id > b.id ? -1 : 0))
    .slice(0, limit)
    .map(r => ({ id: r.id, caught_by: r.fm.caught_by }));
}

export function checklistFor(brain, area, ledger, areas, projects) {
  const rules = brain.pages
    .filter(p => p.type === 'rule' && p.fm.area === area && projects.includes(p.project))
    .map(p => `- ${p.fm.title || p.id}: ${p.fm.check}`);
  const mistakes = mistakeChecks(ledger, areas, [area], 10).map(m => `- ${m.caught_by} [${m.id}]`);
  return [`RULES (${area})`, ...rules, `MISTAKES (${area})`, ...mistakes];
}
