import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { join, resolve, dirname, sep } from 'node:path';
import { loadBrain, resolveProject } from './page.mjs';
import { TYPES, TEMPLATES, ENUMS } from './schema.mjs';
import { checkBrain } from './check.mjs';
import { queryBrain, whyPage, showPage, findPage } from './query.mjs';
import { logUsage, readUsage } from './usage.mjs';
import { distill, report, usageLine } from './maint.mjs';
import { lintBrain } from './lint.mjs';
import { homedir } from 'node:os';
import { cardCount, formatLine } from '../card_count.mjs';
import { checklistFor } from './checklist.mjs';
import { gateTask, markDone } from './roadmap.mjs';
import { contextFor } from './context.mjs';
import { loadLedger } from '../ledger.mjs';
import { addQuestion } from '../brainbank.mjs';
import { captureRoot, newLedgerRecords, captureLines } from './capture.mjs';
import { readJobs } from './facts_jobs.mjs';
import { gitFacts } from './facts_git.mjs';
import { repoOf, prState } from './facts_pr.mjs';
import { objectiveFacts } from './facts_objective.mjs';
import { runTriage } from './triage_run.mjs';
import { runTriageDelete } from './triage_delete.mjs';
import { runWorktreeRm } from './worktree_rm.mjs';
import { formatTriage, countLines } from './triage_report.mjs';
import { spawnSync } from 'node:child_process';
import { workRepoWall } from './work_repo.mjs';

const USAGE = 'usage: brain <add|bank|check|query|show|why|context|gate|roadmap|capture|checklist|distill|usage|report|lint|facts|triage|worktree|daily|stray|park|objective>';

function flag(argv, name) {
  const i = argv.indexOf(name);
  return i >= 0 ? argv[i + 1] : undefined;
}

function cmdCheck(ctx, argv = []) {
  const brain = loadBrain(ctx.root);
  const findings = checkBrain(brain, {
    today: ctx.today, ledgerDir: ctx.ledgerDir,
    quotesRoot: flag(argv, '--quotes'), memRoot: flag(argv, '--mem'),
  });
  const lines = findings.map(f => `${f.level.toUpperCase()} ${f.page}: ${f.msg}`);
  const e = findings.filter(f => f.level === 'error').length;
  const w = findings.length - e;
  lines.push(`ok: ${brain.pages.length} pages, ${e} errors, ${w} warnings`);
  return { stdout: lines.join('\n') + '\n', code: e > 0 ? 1 : 0 };
}

const FIXED_SLUG = ['product', 'roadmap', 'person'];
const fail = (code, msg) => ({ stdout: `${msg}\n`, code });

function cmdAdd(ctx, argv) {
  const pos = [];
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--project' || argv[i] === '--status' || argv[i] === '--title' || argv[i] === '--body-file') i++;
    else pos.push(argv[i]);
  }
  const [type, slugArg] = pos;
  const title = flag(argv, '--title');
  const bodyFile = flag(argv, '--body-file');
  if (argv.includes('--title') && (typeof title !== 'string' || /[\r\n]/.test(title))) return fail(2, 'bad --title: one line of text');
  let body;
  if (argv.includes('--body-file')) {
    try {
      if (typeof bodyFile !== 'string') throw new Error('no path');
      body = readFileSync(bodyFile, 'utf8');
    } catch { return fail(2, `cannot read --body-file ${bodyFile}`); }
    if (Buffer.byteLength(body) > 64 * 1024) return fail(2, '--body-file over 64 KB');
  }
  const status = flag(argv, '--status');
  if (status !== undefined && (type !== 'objective' || !ENUMS.objectiveStatus.includes(status))) return fail(2, `bad --status ${status}`);
  if (!TYPES.includes(type)) return fail(2, `unknown type ${type}`);

  let projects = {};
  try { projects = JSON.parse(readFileSync(join(ctx.root, 'projects.json'), 'utf8')); } catch { /* none */ }
  const given = flag(argv, '--project');
  const project = given ?? (ctx.cwd ? resolveProject(ctx.cwd, projects) : null);
  if (!project) return fail(2, 'no project: pass --project');
  if (!Object.prototype.hasOwnProperty.call(projects, project)) return fail(2, `unknown project ${project}`);

  const slug = FIXED_SLUG.includes(type) ? type : slugArg;
  if (typeof slug !== 'string' || !/^[a-z0-9][a-z0-9-]{0,63}$/.test(slug)) return fail(2, `bad slug ${slug}`);

  const dest = resolve(ctx.root, project, type, `${slug}.md`);
  if (!dest.startsWith(resolve(ctx.root) + sep)) return fail(2, 'destination outside brain');
  if (existsSync(dest)) return fail(1, `exists: ${project}/${type}/${slug}.md`);

  if (status === 'active') { const refuse = activeCapRefusal(ctx); if (refuse) return refuse; }
  let text = TEMPLATES[type].replace(/^verified: $/m, `verified: ${ctx.today}`).replace(/^checked: $/m, 'checked: false');
  if (status) text = text.replace(/^status: $/m, `status: ${status}`);
  if (title !== undefined) text = text.replace(/^title: $/m, () => `title: ${title}`);
  if (body !== undefined) {
    const end = text.indexOf('\n---\n', 4) + 5;
    text = text.slice(0, end) + (body.endsWith('\n') ? body : body + '\n');
  }
  mkdirSync(dirname(dest), { recursive: true });
  writeFileSync(dest, text);
  return fail(0, `created ${project}/${type}/${slug}.md`);
}

// Hard cap: at most 3 product objective pages with status active across all projects. kind: plumbing (by design) is exempt.
export const ACTIVE_LIMIT = 3;
function activeCapRefusal(ctx, exceptPath) {
  const act = loadBrain(ctx.root).pages
    .filter(p => p.type === 'objective' && p.fm.status === 'active' && p.fm.kind !== 'plumbing' && resolve(ctx.root, p.project, 'objective', `${p.slug}.md`) !== exceptPath);
  if (act.length < ACTIVE_LIMIT) return null;
  const oldest = [...act].sort((a, b) => String(a.fm.verified).localeCompare(String(b.fm.verified)) || a.slug.localeCompare(b.slug))[0];
  return fail(1, `${act.length} objectives are active: finish or park one first. PM proposal: park ${oldest.slug} (verified ${oldest.fm.verified}, oldest)`);
}

function cmdObjective(ctx, argv) {
  const pos = [];
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--project' || argv[i] === '--commit') i++;
    else pos.push(argv[i]);
  }
  const [sub, slug, status] = pos;
  const usage = 'usage: brain objective status <slug> <active|parked|done|killed> [--project p] [--commit <sha>]';
  if (sub !== 'status' || !slug || !status || !ENUMS.objectiveStatus.includes(status)) return fail(2, usage);
  const given = flag(argv, '--project');
  const hits = loadBrain(ctx.root).pages.filter(p => p.type === 'objective' && p.slug === slug && (!given || p.project === given));
  if (!hits.length) return fail(1, `not found: objective ${slug}`);
  if (hits.length > 1) return fail(2, `ambiguous objective ${slug}: pass --project`);
  const page = hits[0];
  const dest = resolve(ctx.root, page.project, 'objective', `${slug}.md`);
  if (status === 'active' && page.fm.status !== 'active' && page.fm.kind !== 'plumbing') { const refuse = activeCapRefusal(ctx, dest); if (refuse) return refuse; }
  if (status === 'done') {
    const sha = flag(argv, '--commit');
    const ok = sha && /^[0-9a-f]{4,40}$/i.test(sha)
      && (ctx.gitRun ?? realGitRun)(['--no-optional-locks', 'cat-file', '-e', `${sha}^{commit}`], ctx.repoRoot || ctx.cwd || process.cwd()).code === 0;
    if (!ok) return fail(1, 'done needs a commit');
  }
  const text = readFileSync(dest, 'utf8');
  const next = text.replace(/^status:.*$/m, `status: ${status}`);
  if (next !== text) writeFileSync(dest, next);
  return fail(0, `${page.project}/objective/${slug}.md status ${status}`);
}

// Parked ideas go to objective/<slug>.md as status parked; they never count toward the 3 active.
function cmdPark(ctx, argv) {
  const idea = argv.find((a, i) => !a.startsWith('--') && !(i > 0 && argv[i - 1].startsWith('--')));
  const quote = flag(argv, '--quote');
  const source = flag(argv, '--source');
  if (!idea || !quote || !source) return fail(2, `usage: brain park "<idea>" --quote "<the owner's words>" --source <src> [--objective <slug>] [--project p]`);
  let projects = {};
  try { projects = JSON.parse(readFileSync(join(ctx.root, 'projects.json'), 'utf8')); } catch { /* none */ }
  const project = projectOf(ctx, argv);
  if (!project) return fail(2, 'no project: pass --project');
  if (!Object.prototype.hasOwnProperty.call(projects, project)) return fail(2, `unknown project ${project}`);
  const slug = idea.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 64).replace(/-+$/, '');
  if (!/^[a-z0-9][a-z0-9-]{0,63}$/.test(slug)) return fail(2, `bad slug ${slug}`);
  const dest = resolve(ctx.root, project, 'objective', `${slug}.md`);
  if (!dest.startsWith(resolve(ctx.root) + sep)) return fail(2, 'destination outside brain');
  if (existsSync(dest)) return fail(1, `exists: ${project}/objective/${slug}.md`);
  const one = v => String(v).replace(/\s+/g, ' ').trim();
  const related = flag(argv, '--objective');
  const text = ['---', 'type: objective', `title: ${one(idea)}`, `verified: ${ctx.today}`, 'checked: false',
    `quote: ${one(quote)}`, `source: ${one(source)}`, `date: ${ctx.today}`, `goal: ${one(idea)}`,
    'done_when: unset until the owner says start', 'status: parked', 'budget: none', 'revive_when: the owner says start', '---',
    'Not doing: all of it until the owner says start.' + (related ? ` Came up while on ${one(related)}.` : ''), ''].join('\n');
  mkdirSync(dirname(dest), { recursive: true });
  writeFileSync(dest, text);
  return fail(0, `parked ${project}/objective/${slug}.md`);
}

function projectOf(ctx, argv) {
  const given = flag(argv, '--project');
  if (given) return given;
  let projects = {};
  try { projects = JSON.parse(readFileSync(join(ctx.root, 'projects.json'), 'utf8')); } catch { /* none */ }
  return ctx.cwd ? resolveProject(ctx.cwd, projects) : null;
}

function cmdQuery(ctx, argv) {
  const words = [];
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--project' || argv[i] === '--k') i++;
    else words.push(argv[i]);
  }
  const project = projectOf(ctx, argv) ?? undefined;
  const k = flag(argv, '--k') ? Number(flag(argv, '--k')) : 8;
  const hits = queryBrain(loadBrain(ctx.root), words, { project, k });
  const ids = hits.map(h => `${h.page.project}/${h.page.id}`);
  logUsage(ctx.root, { cmd: 'query', project, pages: ids });
  if (!hits.length) return { stdout: 'no match\n', code: 0 };
  const lines = hits.map((h, i) => {
    const p = h.page;
    const text = String(p.fm.summary || p.body).replace(/\s+/g, ' ').trim().slice(0, 100);
    return `${ids[i]} [${p.type}, verified ${p.fm.verified}] ${text} -> show ${ids[i]}`;
  });
  return { stdout: lines.join('\n') + '\n', code: 0 };
}

function cmdWhy(ctx, argv) {
  const id = argv.find((a, i) => a !== '--project' && argv[i - 1] !== '--project');
  if (!id) return fail(2, 'usage: brain why <page-id> [--project p]');
  const project = projectOf(ctx, argv);
  const brain = loadBrain(ctx.root);
  const root = findPage(brain, project, id);
  const lines = root ? whyPage(brain, root.project, root.id, { ledgerDir: ctx.ledgerDir }) : null;
  if (!lines) return { stdout: `not found: ${id}\n`, code: 1 };
  logUsage(ctx.root, { cmd: 'why', project, pages: [`${root.project}/${root.id}`] });
  return { stdout: lines.join('\n') + '\n', code: 0 };
}

function cmdShow(ctx, argv) {
  const id = argv.find((a, i) => a !== '--project' && argv[i - 1] !== '--project');
  if (!id) return fail(2, 'usage: brain show <page-id> [--project p]');
  const project = projectOf(ctx, argv);
  const r = showPage(loadBrain(ctx.root), project, id);
  if (!r) return fail(1, `not found: ${id}`);
  logUsage(ctx.root, { cmd: 'show', project, pages: [`${r.page.project}/${r.page.id}`] });
  return { stdout: r.text, code: 0 };
}

function cmdChecklist(ctx, argv) {
  const area = argv.find((a, i) => a !== '--project' && argv[i - 1] !== '--project');
  let areas = {};
  try { areas = JSON.parse(readFileSync(join(ctx.root, 'areas.json'), 'utf8')); } catch { /* none */ }
  if (!area || !Object.prototype.hasOwnProperty.call(areas, area)) {
    return fail(2, `unknown area ${area}; known: ${Object.keys(areas).join(', ')}`);
  }
  const project = projectOf(ctx, argv);
  const projects = project ? [project, 'shared'] : ['shared'];
  const ledger = loadLedger(join(ctx.ledgerDir, '..'));
  const lines = checklistFor(loadBrain(ctx.root), area, ledger, areas, projects);
  return { stdout: lines.join('\n') + '\n', code: 0 };
}

function loadAreas(ctx) {
  try { return JSON.parse(readFileSync(join(ctx.root, 'areas.json'), 'utf8')); } catch { return {}; }
}

function cmdGate(ctx, argv) {
  const task = argv.find((a, i) => a !== '--project' && argv[i - 1] !== '--project') ?? '';
  const project = projectOf(ctx, argv);
  const brain = loadBrain(ctx.root);
  let projects = {};
  try { projects = JSON.parse(readFileSync(join(ctx.root, 'projects.json'), 'utf8')); } catch { /* none */ }
  const known = project && project !== 'shared'
    && (Object.prototype.hasOwnProperty.call(projects, project) || brain.pages.some(p => p.project === project));
  if (!known) return fail(2, `unknown project ${project ?? '(none)'}; pass --project <name>`);
  const ledger = loadLedger(join(ctx.ledgerDir, '..'));
  const g = gateTask(brain, project, task, { ledger, areas: loadAreas(ctx) });
  if (g.verdict === 'no-roadmap') return fail(4, `NO ROADMAP for ${project ?? 'unknown'}: proceed as before`);
  const s = g.step;
  const head = {
    next: `NEXT step ${s?.id}: ${s?.title}`,
    'not-next': `NOT NEXT step ${s?.id}: ${s?.title}; waits on ${g.waitsOn.join(',')}`,
    done: `DONE step ${s?.id}`,
    paused: `PAUSED step ${s?.id}: ask the owner`,
    dropped: `DROPPED step ${s?.id}`,
    off: 'NOT ON THE ROADMAP: ask the owner',
  }[g.verdict];
  const lines = [head,
    `decisions: ${g.decisions.map(d => `${project}/${d}`).join(', ')}`,
    `research: ${g.research.map(d => `${project}/${d}`).join(', ')}`,
    `do not redo: ${g.unresolved.map(d => `${project}/${d}`).join(', ')}`,
    'checks:', ...g.checks.map(c => `- ${c}`)];
  const pages = [...g.decisions, ...g.research, ...g.unresolved].map(d => `${project}/${d}`);
  logUsage(ctx.root, { cmd: 'gate', project, pages });
  return { stdout: lines.join('\n') + '\n', code: ['off', 'paused', 'dropped'].includes(g.verdict) ? 3 : 0 };
}

function cmdRoadmap(ctx, argv) {
  if (argv[0] !== 'done') return fail(2, 'usage: brain roadmap done <n> --commit <sha> [--project p]');
  const rest = argv.slice(1);
  const id = rest.find((a, i) => a !== '--project' && a !== '--commit' && rest[i - 1] !== '--project' && rest[i - 1] !== '--commit');
  const sha = flag(rest, '--commit');
  const project = projectOf(ctx, rest);
  if (!id || sha === undefined) return fail(2, 'usage: brain roadmap done <n> --commit <sha> [--project p]');
  if (!project) return fail(2, 'no project: pass --project');
  const dest = resolve(ctx.root, project, 'roadmap', 'roadmap.md');
  if (!dest.startsWith(resolve(ctx.root) + sep) || !existsSync(dest)) return fail(1, `no roadmap for ${project}`);
  let text = readFileSync(dest, 'utf8');
  try { text = markDone(text, id, sha); } catch (e) { return fail(1, e.message); }
  text = text.replace(/^verified:.*$/m, `verified: ${ctx.today}`);
  writeFileSync(dest, text);
  return { stdout: `step ${id} done ${sha}\n`, code: 0 };
}

const CAPTURE_PROMPTS = [
  'Roadmap step: is the step you worked on done? Then: brain roadmap done <n> --commit <sha>',
  'Missed fact: did this session need a fact the brain did not give? Then: brain bank add',
  `Parked ideas: new ideas from this session go to the parked list: brain park "<idea>" --quote "<the owner's words>" --source <src>, not into a new session`,
];

function cmdCapture(ctx, argv) {
  const project = projectOf(ctx, argv) ?? 'shared';
  const records = newLedgerRecords(captureRoot(flag(argv, '--ledger-root')), { base: flag(argv, '--base') ?? 'main' });
  const lines = captureLines(loadBrain(ctx.root), records, { project });
  return { stdout: [...lines, ...CAPTURE_PROMPTS].join('\n') + '\n', code: 0 };
}

function cmdContext(ctx, argv) {
  const project = argv.find((a, i) => a !== '--project' && argv[i - 1] !== '--project') ?? projectOf(ctx, argv);
  const brain = loadBrain(ctx.root);
  const ledger = loadLedger(join(ctx.ledgerDir, '..'));
  const r = contextFor(brain, project, { ledger, areas: loadAreas(ctx), cmd: ctx.binPath });
  logUsage(ctx.root, { cmd: 'context', project, pages: r.pages });
  return { stdout: r.lines.join('\n') + '\n', code: 0 };
}

function cmdDistill(ctx) {
  const r = distill(loadBrain(ctx.root), readUsage(ctx.root), { today: ctx.today });
  const lines = [`unused: ${r.unused.join(', ')}`, `over cap: ${r.overCap.join(', ')}`, `keep (unresolved): ${r.keep.join(', ')}`];
  return { stdout: lines.join('\n') + '\n', code: 0 };
}

function cmdReport(ctx) {
  return { stdout: report(loadBrain(ctx.root), { today: ctx.today }).join('\n') + '\n', code: 0 };
}

function cmdLint(ctx) {
  const fs = lintBrain(loadBrain(ctx.root), { today: ctx.today });
  const n = k => fs.filter(f => f.kind === k).length;
  const lines = fs.map(f => `LINT ${f.kind} ${f.page}: ${f.msg}`);
  lines.push(`lint: ${n('overdue')} overdue, ${n('superseded')} superseded, ${n('orphan')} orphaned`);
  return { stdout: lines.join('\n') + '\n', code: 0 };
}

function cmdUsage() {
  const file = process.env.BRAIN_USAGE_FILE || join(homedir(), '.claude', 'usage-latest.json');
  let data = null;
  try { data = JSON.parse(readFileSync(file, 'utf8')); } catch { /* none */ }
  const line = usageLine(data);
  return { stdout: (line ?? 'no usage data yet: status line not installed or no session has rendered') + '\n', code: 0 };
}

function flags(argv, name) {
  const out = [];
  argv.forEach((a, i) => { if (a === name && argv[i + 1] !== undefined) out.push(argv[i + 1]); });
  return out;
}

const BANK_USAGE = 'usage: brain bank add --question "..." --answer "..." --source "..." --source-page p/t/s [--exact v | --regex r | --fact f ...] [--bank dir] [--found date]';

function cmdBank(ctx, argv) {
  if (argv[0] !== 'add') return fail(2, BANK_USAGE);
  const a = argv.slice(1);
  const question = flag(a, '--question'), answer = flag(a, '--answer');
  const source = flag(a, '--source'), sourcePage = flag(a, '--source-page');
  const exact = flag(a, '--exact'), regex = flag(a, '--regex'), facts = flags(a, '--fact');
  const kinds = [exact !== undefined, regex !== undefined, facts.length > 0].filter(Boolean).length;
  if (!question || !answer || !source || !sourcePage || kinds !== 1) return fail(2, BANK_USAGE);
  const dir = flag(a, '--bank') || process.env.BRAIN_BANK_DIR;
  if (!dir) return fail(1, 'brain bank dir required: pass --bank or set BRAIN_BANK_DIR');
  if (!existsSync(dir)) return fail(1, `brain bank missing: ${dir}`);
  const match = exact !== undefined ? { kind: 'exact', value: exact } : regex !== undefined ? { kind: 'regex', value: regex } : { kind: 'facts', facts };
  let r;
  try {
    r = addQuestion(dir, { question, answer, source, source_page: sourcePage, match, found: flag(a, '--found') ?? ctx.today });
  } catch (e) {
    return fail(1, e.code === 'ENOENT' ? `brain bank missing: ${dir}` : e.message);
  }
  return { stdout: `added ${r.id} digest ${r.digest.slice(0, 12)}\n`, code: 0 };
}

function cmdObjectiveFacts(ctx, ref) {
  const [project, slug] = String(ref ?? '').split('/');
  const brain = loadBrain(ctx.root);
  const page = brain.pages.find(p => p.type === 'objective' && p.project === project && p.slug === slug);
  if (!page) return fail(1, `not found: objective ${ref}`);
  const f = objectiveFacts(page, { brain, repoRoot: ctx.repoRoot || ctx.cwd || process.cwd(), gitRun: ctx.gitRun, ghRun: ctx.ghRun });
  const lines = [`ledger: ${f.ledger.path ?? '-'} exists:${f.ledger.exists} last:${f.ledger.lastLine ?? '-'}`];
  for (const s of f.specs) lines.push(`spec: ${s.path} exists:${s.exists}`);
  for (const d of f.defects) lines.push(`defect: ${d.id} exists:${d.exists}`);
  for (const b of f.branches) lines.push(`branch: ${b.name} exists:${b.exists} merged:${b.merged ?? '-'}`);
  for (const p of f.prs) lines.push(`pr: ${p.href} ${p.state}`);
  return { stdout: lines.join('\n') + '\n', code: 0 };
}

function cmdFacts(ctx, argv) {
  if (argv.includes('--objective')) return cmdObjectiveFacts(ctx, flag(argv, '--objective'));
  const noGit = argv.includes('--no-git');
  const noPr = argv.includes('--no-pr');
  const gitCache = new Map();
  const lines = [];
  for (const j of readJobs(ctx.jobsDir)) {
    if (j.error) { lines.push(`${j.id} UNREADABLE ${j.error}`); continue; }
    let g = {};
    if (!noGit && j.cwd) {
      if (!gitCache.has(j.cwd)) gitCache.set(j.cwd, gitFacts(j.cwd, { run: ctx.gitRun }));
      g = gitCache.get(j.cwd);
    }
    const show = v => (noGit || v === undefined ? '-' : String(v));
    const prs = j.prs.map(p => {
      const r = repoOf(p.href);
      return `${r ? r.number : '?'}=${noPr ? '-' : prState(p, { run: ctx.ghRun })}`;
    }).join(',');
    lines.push(`${j.id} ${j.state} "${j.name ?? ''}" ${j.cwd ?? ''} merged:${show(g.merged)} dirty:${show(g.dirty)} unpushed:${show(g.unpushed)} prs:${prs || '0'}`);
  }
  return { stdout: lines.length ? lines.join('\n') + '\n' : '', code: 0 };
}

// Read-only git runner for the real command line; tests inject ctx.gitRun.
export const realGitRun = (args, cwd) => {
  const r = spawnSync('git', args, { cwd, encoding: 'utf8', env: { ...process.env, GIT_OPTIONAL_LOCKS: '0' } });
  return { code: r.status === null ? -1 : r.status, stdout: r.stdout || '', stderr: r.stderr || '' };
};

function triageResult(ctx, argv) {
  return runTriage({ ...ctx, gitRun: ctx.gitRun ?? realGitRun }, { noPr: argv.includes('--no-pr') });
}

function cmdTriage(ctx, argv) {
  if (argv[0] === 'delete') return runTriageDelete({ ...ctx, gitRun: ctx.gitRun ?? realGitRun }, argv.slice(1));
  if (argv.some(a => a !== '--no-pr')) return fail(2, 'usage: brain triage [--no-pr] | triage delete --approved <file>');
  const { jobs, res } = triageResult(ctx, argv);
  return { stdout: formatTriage(res, jobs), code: 0 };
}

function cmdWorktree(ctx, argv) {
  if (argv[0] !== 'rm') return fail(2, 'usage: brain worktree rm --approved <file>');
  return runWorktreeRm({ ...ctx, gitRun: ctx.gitRun ?? realGitRun }, argv.slice(1));
}

function cmdDaily(ctx, argv) {
  if (argv.includes('--due')) {
    const done = readUsage(ctx.root).some(r => r.cmd === 'daily' && String(r.ts).startsWith(ctx.today));
    return { stdout: (done ? 'done today' : 'due') + '\n', code: 0 };
  }
  if (argv.some(a => a !== '--no-pr')) return fail(2, 'usage: brain daily [--due] [--no-pr]');
  const lintLine = cmdLint(ctx).stdout.trim().split('\n').pop();
  const { res } = triageResult(ctx, argv);
  const cardsLine = (() => { try { return formatLine(cardCount({ home: ctx.claudeHome ?? homedir() })); } catch { return 'cards: unavailable'; } })();
  logUsage(ctx.root, { cmd: 'daily', ts: ctx.today + 'T' + new Date().toISOString().slice(11) });
  return { stdout: ['DAILY ' + ctx.today, lintLine, cardsLine, ...countLines(res)].join('\n') + '\n', code: 0 };
}

function cmdStray(ctx, argv) {
  const si = argv.indexOf('--since');
  const since = si >= 0 ? argv[si + 1] : undefined;
  if (argv.some((a, i) => a !== '--since' && argv[i - 1] !== '--since') || (si >= 0 && !/^\d{4}-\d{2}-\d{2}$/.test(since ?? ''))) return fail(2, 'usage: brain stray [--since YYYY-MM-DD]');
  const rows = readUsage(ctx.root).filter(r => r.cmd === 'stray' && (!since || String(r.ts).slice(0, 10) >= since));
  const ids = new Set();
  let anon = 0;
  for (const r of rows) { if (r.session) ids.add(String(r.session)); else anon++; }
  return { stdout: `stray sessions: ${ids.size + anon}\n`, code: 0 };
}

const WRITES = new Set(['add', 'bank', 'objective', 'park', 'roadmap']);

export function runBrain(argv, ctx) {
  // Work repo = where the session runs (ctx.workDir), not ctx.cwd, which tests fake for project lookup.
  if (WRITES.has(argv[0])) {
    const wall = workRepoWall(ctx.workDir ?? process.cwd());
    if (wall) return fail(1, wall);
  }
  switch (argv[0]) {
    case 'triage': return cmdTriage(ctx, argv.slice(1));
    case 'worktree': return cmdWorktree(ctx, argv.slice(1));
    case 'stray': return cmdStray(ctx, argv.slice(1));
    case 'daily': return cmdDaily(ctx, argv.slice(1));
    case 'facts': return cmdFacts(ctx, argv.slice(1));
    case 'distill': return cmdDistill(ctx);
    case 'report': return cmdReport(ctx);
    case 'lint': return cmdLint(ctx);
    case 'usage': return cmdUsage();
    case 'context': return cmdContext(ctx, argv.slice(1));
    case 'capture': return cmdCapture(ctx, argv.slice(1));
    case 'roadmap': return cmdRoadmap(ctx, argv.slice(1));
    case 'gate': return cmdGate(ctx, argv.slice(1));
    case 'checklist': return cmdChecklist(ctx, argv.slice(1));
    case 'show': return cmdShow(ctx, argv.slice(1));
    case 'why': return cmdWhy(ctx, argv.slice(1));
    case 'query': return cmdQuery(ctx, argv.slice(1));
    case 'bank': return cmdBank(ctx, argv.slice(1));
    case 'add': return cmdAdd(ctx, argv.slice(1));
    case 'objective': return cmdObjective(ctx, argv.slice(1));
    case 'park': return cmdPark(ctx, argv.slice(1));
    case 'check': return cmdCheck(ctx, argv.slice(1));
    default: return { stdout: USAGE + '\n', code: 2 };
  }
}
