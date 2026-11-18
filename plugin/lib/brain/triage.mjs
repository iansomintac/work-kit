// Triage engine: groups background jobs and decides what may be deleted.
// Pure: no child_process, no fs. Every unsure case fails toward NOT safe.

const norm = s => String(s).toLowerCase().replace(/[\\/ ]/g, '-');

export const PROTECTED_IDS = [];
export const PROTECTED_FOLDERS = [];
const BASE_BRANCHES = ['main', 'master'];

export const isLive = job => !['done', 'failed', 'stopped'].includes(job.state);

const list = v => (Array.isArray(v) ? v : v == null || v === '' ? [] : [v]);
const cwdOf = job => (typeof job.cwd === 'string' ? norm(job.cwd) : '');

// Cards list 8-char short ids; a full id matches its own short id, never a different one.
const sameSession = (id, s) => id === s || (String(s).length === 8 && String(id).length > 8 && String(id).startsWith(s));

export function matchObjective(job, objectives) {
  const ids = [job.id, job.sessionId].filter(Boolean);
  for (const o of objectives) {
    if (list(o.fm?.sessions).some(s => ids.some(i => sameSession(i, s)))) return o;
  }
  const c = cwdOf(job);
  if (!c) return null;
  let best = null;
  let bestLen = 0;
  for (const o of objectives) {
    for (const f of list(o.fm?.folders)) {
      const n = norm(f);
      if (n && c.includes(n) && n.length > bestLen) { best = o; bestLen = n.length; }
    }
  }
  return best;
}

const HANDOFF = /handed off to (?:session )?([0-9a-f]{8})/;

export function chainOf(jobId, jobs) {
  const out = [jobId];
  let cur = jobId;
  for (;;) {
    const j = jobs.find(x => x.id === cur);
    const m = j && typeof j.detail === 'string' ? j.detail.match(HANDOFF) : null;
    if (!m || out.includes(m[1])) return out;
    out.push(m[1]);
    cur = m[1];
  }
}

const liveJobs = jobs => jobs.filter(j => !j.error && isLive(j));

function protectedWhy(job, objectives, jobs) {
  if (PROTECTED_IDS.includes(job.id)) return `id ${job.id}`;
  const c = cwdOf(job);
  const frag = PROTECTED_FOLDERS.find(f => c.includes(norm(f)));
  if (frag) return `folder ${frag}`;
  for (const o of objectives) {
    for (const h of list(o?.fm?.held_by)) {
      if (chainOf(h, jobs).includes(job.id)) return `in the chain of held_by ${h}`;
    }
  }
  return null;
}

function gitKnown(g) {
  return !!g && g.exists === true && !g.error && typeof g.dirty === 'boolean'
    && typeof g.ignored === 'number' && (g.merged === 'ancestor' || g.merged === 'content' || g.merged === 'no');
}

function pushedOrMerged(g, prs) {
  // A session sitting on the base branch itself is "merged" by definition (L1), so only a clean upstream counts.
  if (BASE_BRANCHES.includes(g.branch)) return g.hasUpstream === true && g.unpushed === 0;
  if (g.merged === 'ancestor' || g.merged === 'content') return true;
  // PR facts carry no head sha, so a merged PR is trusted only when no unpushed commits are visible.
  if (prs.some(p => p && p.state === 'MERGED') && !(typeof g.unpushed === 'number' && g.unpushed > 0)) return true;
  return g.hasUpstream === true && g.unpushed === 0;
}

export function deleteBlockers(job, ctx = {}) {
  const { facts, objective, jobs = [], prs = [] } = ctx;
  const out = [];
  if (isLive(job)) out.push(`state ${job.state} is not done, failed or stopped`);
  if (!objective) out.push('no objective');
  else if (!['done', 'parked', 'killed'].includes(objective.fm?.status) || objective.fm?.checked !== true) out.push('objective not ruled by the owner');
  if (!gitKnown(facts)) out.push('git state unknown');
  else {
    if (facts.dirty) out.push('uncommitted changes');
    if (!pushedOrMerged(facts, prs)) out.push('work not pushed or merged');
    if (facts.ignored > 0) out.push('ignored files present');
    if (facts.locked) out.push('worktree locked');
  }
  const others = liveJobs(jobs).filter(j => j.id !== job.id);
  const me = cwdOf(job);
  const within = (a, b) => a === b || a.startsWith(b + '-');
  const sharer = me ? others.find(j => { const c = cwdOf(j); return c && (within(c, me) || within(me, c)); }) : null;
  if (sharer) out.push(`shares folder with running ${sharer.id}`);
  if (jobs.some(j => j.error)) out.push('unreadable job records: dependants unknown');
  const keys = [job.id, job.sessionId].filter(Boolean);
  const mentions = j => [j.intent, j.detail, j.name].some(t => typeof t === 'string' && keys.some(k => t.includes(k)));
  const dep = others.find(j => mentions(j)
    || chainOf(j.id, jobs).includes(job.id)
    || chainOf(job.id, jobs).includes(j.id));
  if (dep) out.push(`depended on by running ${dep.id}`);
  const objectives = ctx.objectives || (objective ? [objective] : []);
  if (protectedWhy(job, objectives, jobs)) out.push('protected');
  return out;
}

const empty = v => v == null || v === '' || (Array.isArray(v) && v.length === 0);

function heldBy(objective, jobs) {
  for (const h of list(objective?.fm?.held_by)) {
    const chain = chainOf(h, jobs);
    const idx = chain.findIndex(id => { const j = jobs.find(x => x.id === id); return j && !j.error && isLive(j); });
    if (idx >= 0) return `held by running ${chain[idx]} (chain ${chain.slice(0, idx + 1).join(' -> ')})`;
  }
  return null;
}

function nextStep(job, g, prs, objective) {
  if (g.dirty === true) {
    return typeof g.dirtyCount === 'number' ? `commit or discard ${g.dirtyCount} uncommitted files` : 'commit or discard uncommitted files';
  }
  if (typeof g.unpushed === 'number' && g.unpushed > 0) return `push ${g.unpushed} commits`;
  const merged = g.merged === 'ancestor' || g.merged === 'content';
  const open = prs.find(p => p && p.state === 'OPEN');
  if (open) {
    const n = String(open.href || '').match(/(\d+)\/?$/);
    return `get PR ${n ? n[1] : open.href} reviewed and merged`;
  }
  if (!merged && !prs.some(p => p && p.state === 'MERGED')) return `open a PR for ${g.branch || 'this branch'}`;
  return objective?.fm?.done_when ?? 'finish the work';
}

export function triage(jobs, factsById = {}, objectives = []) {
  const res = { running: [], needsYou: [], finish: [], park: [], leave: [], safe: [], safeIfRuled: [], unmatched: [], unreadable: [], byObjective: new Map() };
  for (const job of jobs) {
    const objective = job.error ? null : matchObjective(job, objectives);
    const add = (group, entry) => {
      const e = { job, objective, ...entry };
      res[group].push(e);
      if (objective && group !== 'unreadable') {
        const key = `${objective.project}/${objective.slug}`;
        if (!res.byObjective.has(key)) res.byObjective.set(key, []);
        res.byObjective.get(key).push(e);
      }
    };
    // 1
    if (job.error) { add('unreadable', { reason: job.error }); continue; }
    // 2
    if (isLive(job)) {
      if (job.state === 'blocked') add('needsYou', { reason: job.needs ?? `question not recorded (detail: ${job.detail})` });
      else add('running', { reason: `state ${job.state}` });
      continue;
    }
    // 3
    const why = protectedWhy(job, objectives, jobs);
    if (why) { add('running', { reason: `protected this run: ${why}` }); continue; }
    // 4
    if (objective && !empty(objective.fm?.held_by)) {
      const held = heldBy(objective, jobs);
      const evidenceWait = empty(objective.fm?.evidence) ? "held until the objective's evidence names the results" : null;
      if (held || evidenceWait) { add('running', { reason: [held, evidenceWait].filter(Boolean).join('; ') }); continue; }
    }
    // 5
    if (!objective) { add('unmatched', { reason: 'no objective matches this session' }); continue; }
    // 6
    const facts = factsById[job.id];
    const g = facts?.git;
    const prs = facts?.prs || [];
    const blockers = deleteBlockers(job, { facts: g, objective, jobs, prs, objectives });
    if (blockers.length === 0) {
      add('safe', { reason: 'no delete blockers', ...(g?.junction ? { junction: true } : {}) });
      continue;
    }
    if (blockers.length === 1 && blockers[0] === 'objective not ruled by the owner') {
      add('safeIfRuled', { reason: blockers[0], ...(g?.junction ? { junction: true } : {}) });
      continue;
    }
    // 7
    const work = blockers.includes('uncommitted changes') || blockers.includes('work not pushed or merged');
    const status = objective.fm?.status;
    if (work && status === 'active') {
      // flag confirmed with `claude --help`: -r, --resume [value]
      add('finish', { reason: blockers.join('; '), next: nextStep(job, g, prs, objective), resume: `claude --resume ${job.sessionId}` });
    } else if (work && (status === 'parked' || status === 'killed')) {
      add('park', { reason: `objective is ${status}; ${blockers.join('; ')}` });
    } else {
      add('leave', { reason: blockers.join('; ') });
    }
  }
  return res;
}
