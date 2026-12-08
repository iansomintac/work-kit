// Gathers the facts for a triage dry run: jobs, git facts once per distinct cwd, PR states, objectives.
// Read-only. Runners (ctx.gitRun, ctx.ghRun) are injected; this module starts no process.
import { loadBrain } from './page.mjs';
import { readJobs } from './facts_jobs.mjs';
import { gitFacts } from './facts_git.mjs';
import { prState } from './facts_pr.mjs';
import { triage } from './triage.mjs';

export function runTriage(ctx, { noPr = false } = {}) {
  const jobs = readJobs(ctx.jobsDir);
  const gitCache = new Map();
  const prCache = new Map();

  // gitFacts reads `status --porcelain` itself; count its lines here (from the same call) for the "commit or discard N files" text.
  const factsFor = cwd => {
    if (!gitCache.has(cwd)) {
      let dirtyCount;
      const run = ctx.gitRun && ((args, dir) => {
        const r = ctx.gitRun(args, dir);
        if (r && r.code === 0 && args.join(' ') === '--no-optional-locks status --porcelain') {
          dirtyCount = String(r.stdout || '').split('\n').filter(l => l.trim()).length;
        }
        return r;
      });
      const g = gitFacts(cwd, { run });
      gitCache.set(cwd, dirtyCount === undefined ? g : { ...g, dirtyCount });
    }
    return gitCache.get(cwd);
  };
  const stateOf = pr => {
    if (noPr) return 'unknown';
    if (!prCache.has(pr.href)) prCache.set(pr.href, prState(pr, { run: ctx.ghRun }));
    return prCache.get(pr.href);
  };

  const factsById = {};
  for (const j of jobs) {
    if (j.error) continue;
    factsById[j.id] = {
      git: j.cwd ? factsFor(j.cwd) : undefined,
      prs: j.prs.map(p => ({ href: p.href, state: stateOf(p) })),
    };
  }
  const objectives = loadBrain(ctx.root).pages.filter(p => p.type === 'objective');
  return { jobs, res: triage(jobs, factsById, objectives) };
}
