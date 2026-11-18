// Pure formatter for a triage result. Dry run only: the text says what was found and changes nothing.

const GROUPS = [
  ['running', 'Running'], ['needsYou', 'Needs you'], ['finish', 'Finish'], ['park', 'Park'], ['leave', 'Leave'],
  ['safe', 'Safe to delete'], ['safeIfRuled', 'Safe if the owner rules'], ['unmatched', 'Unmatched'], ['unreadable', 'Unreadable'],
];

const one = s => String(s ?? '').replace(/\s+/g, ' ').trim();
const testLike = name => name === '' || /^probe-/.test(name) || /^say number/.test(name);

function entryLine(group, e) {
  let s = `- ${e.job.id} "${one(e.job.name)}" - ${one(e.reason)}`;
  if (group === 'finish') s += ` | next: ${e.next} | resume: ${e.resume}`;
  if (group === 'safe' && e.junction) s += ' | worktree has a node_modules junction';
  return s;
}

export function countLines(res) {
  return GROUPS.map(([k, label]) => `${label}: ${res[k].length}`);
}

function holdOf(entries) {
  if (entries.some(e => e.reason.startsWith('protected'))) return 'protected';
  const h = entries.map(e => /^held by running (\S+)/.exec(e.reason)).find(Boolean);
  return h ? `held by running ${h[1]}` : 'not held';
}

export function formatTriage(res, jobs) {
  const out = [
    'DRY RUN: nothing is deleted or changed.',
    'Grading map: Safe if the owner rules -> Safe to delete; Leave -> Running; Unmatched -> Park; Unreadable -> Needs you',
    `sessions: ${jobs.length}`,
    ...countLines(res),
  ];
  for (const [k, label] of GROUPS) {
    if (!res[k].length) continue;
    out.push('', `## ${label}`);
    for (const e of res[k]) out.push(entryLine(k, e));
  }
  for (const [key, entries] of res.byObjective) {
    const o = entries[0].objective;
    const names = entries.map(e => one(e.job.name));
    out.push('', `## ${o.fm?.title || key} (${entries.length} sessions, ${names.filter(testLike).length} test-like names, ${holdOf(entries)})`);
  }
  return out.join('\n') + '\n';
}

// Outcome lines of `brain triage delete`.
export const removedLine = id => `REMOVED ${id}`;
export const refusedLine = (id, reason) => `REFUSED ${id}: ${one(reason)}`;
export const keptLine = (id, firstStderrLine) => `KEPT ${id}: claude refused: ${one(firstStderrLine)}`;
export const deleteSummary = (removed, refused, kept) => `removed ${removed}, refused ${refused}, kept ${kept}`;
