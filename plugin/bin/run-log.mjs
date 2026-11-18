#!/usr/bin/env node
// The lead's run progress log: .kit/runs/<run>/progress.md. See RUN-LOOP.md in the talk-and-run skill. The progress log is written only through this file.
//
//   node "${CLAUDE_PLUGIN_ROOT}/bin/run-log.mjs" init <run> [--repo <dir>]
//   node "${CLAUDE_PLUGIN_ROOT}/bin/run-log.mjs" row <run> --task N --role R --status S
//        [--tokens N] [--cost USD] [--wall S] [--denials N] [--note TEXT]
//        [--why REASON] [--model M] [--effort E] [--resolved M] [--repo <dir>]
//   node "${CLAUDE_PLUGIN_ROOT}/bin/run-log.mjs" strike <run> --task N [--repo <dir>]
//        prints {"strikes","next","note"}; at two fails it appends the
//        task row "parked / two strikes" (once).
//
// The lead writes exactly one row per helper run (a helper cannot see its own
// token count). A helper-role row (every role except check-cmd, task and lead)
// needs --tokens N, a positive whole number the helper reported (never 0), or
// --tokens unknown --why "<reason>" (written as "not measured" with the note
// "tokens unknown: <reason>"). Parked, blocked, awaiting, waiting and over-cap
// rows need neither. Role usage is lead-only: tokens for a helper whose row was
// already logged without them; it needs --tokens N, and counts as no build,
// check or strike. Usage that was not measured is written "not measured", never 0.
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, posix, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO = process.cwd();

export const HEADER = '| time | task | role | status | tokens | cost_usd | wall_s | denials | note | requested_model | requested_effort | resolved_model |\n|---|---|---|---|---|---|---|---|---|---|---|---|\n';
/** Statuses the lead writes (RUN-LOOP.md) plus the driver's own row statuses. */
export const STATUSES = ['done', 'fail', 'parked', 'blocked', 'awaiting', 'waiting', 'ok', 'pass', 'timeout', 'over-cap', 'usage-unknown'];

const clean = (s) => String(s ?? '').replace(/[|\r\n]+/g, ' ').trim().slice(0, 120);
const label = (v) => (v === null || v === undefined ? null : clean(v));
const nm = (v) => (v === null || v === undefined ? 'not measured' : v);

export const progressPath = (repo = REPO, run) => join(repo, '.kit', 'runs', run, 'progress.md');

export function initRun({ repo = REPO, run }) {
  const file = progressPath(repo, run);
  mkdirSync(dirname(file), { recursive: true });
  if (!existsSync(file)) writeFileSync(file, `# Run ${run} progress\n\n${HEADER}`);
  return file;
}

export function formatRow({ task, role, status, tokens = null, costUsd = null, wallSec = 0, denials = 0, note = '', model = null, effort = null, resolvedModel = null, now = Date.now }) {
  return `| ${new Date(now()).toISOString()} | ${task} | ${role} | ${status} | ${nm(tokens)} | ${nm(costUsd)} | ${wallSec} | ${denials} | ${clean(note)} | ${nm(label(model))} | ${nm(label(effort))} | ${nm(label(resolvedModel))} |\n`;
}

export function addRow({ repo = REPO, run, ...row }) {
  const file = initRun({ repo, run });
  appendFileSync(file, formatRow(row));
}

/** Data rows as cell arrays: [time, task, role, status, tokens, cost_usd, wall_s, denials, note, ...]. */
export function readRows({ repo = REPO, run }) {
  const file = progressPath(repo, run);
  if (!existsSync(file)) return [];
  return readFileSync(file, 'utf8').split('\n').filter((l) => /^\| \d{4}-/.test(l)).map((l) => l.split('|').slice(1, -1).map((c) => c.trim()));
}

/** The review-round cap (S1-14, gap G-1): a third review round is refused unless the task is parked or the owner approved. */
export const REVIEW_CAP = 2;

/**
 * What the next review of a task may cover. Round 1 is a full review; later rounds re-check only the must-fixes the
 * earlier failed `review` rows listed (their notes). Round 3 is refused unless `approved` (the owner) or the task has a parked row.
 */
export function reviewScope({ repo = REPO, run, task, approved = false }) {
  const mine = readRows({ repo, run }).filter((r) => r[1] === String(task));
  const done = mine.filter((r) => r[2] === 'review');
  const round = done.length + 1;
  const mustFixes = done.filter((r) => r[3] === 'fail').map((r) => r[8]).filter(Boolean);
  const parked = mine.some((r) => r[2] === 'task' && r[3] === 'parked');
  const refused = round > REVIEW_CAP && !approved && !parked;
  return {
    round, scope: round === 1 ? 'full' : 'must-fixes-only', mustFixes, refused,
    ...(refused ? { reason: `review round ${round} is over the cap of ${REVIEW_CAP}; to fix: park the task or get the owner's approval` } : {}),
  };
}

/** Retry once, park after two strikes: count this task's fail rows. */
export function strike({ repo = REPO, run, task, now = Date.now }) {
  const mine = readRows({ repo, run }).filter((r) => r[1] === String(task));
  // Review fix rounds (role review) are not strikes; they have their own cap of 2 (S1-14, RUN-LOOP section 6).
  const strikes = mine.filter((r) => r[3] === 'fail' && r[2] !== 'review' && r[2] !== 'usage').length;
  const reviewRounds = mine.filter((r) => r[2] === 'review').length;
  const parkedRow = mine.some((r) => r[2] === 'task' && r[3] === 'parked');
  const review = { reviewRounds, ...(reviewRounds > REVIEW_CAP && !parkedRow ? { reviewCapped: true } : {}) };
  if (strikes < 2) return { strikes, next: strikes === 0 ? 'build' : 'retry', note: '', ...review };
  if (!mine.some((r) => r[2] === 'task' && r[3] === 'parked')) addRow({ repo, run, task, role: 'task', status: 'parked', note: 'two strikes', now });
  return { strikes, next: 'parked', note: 'two strikes', ...review };
}

function parseArgs(argv) {
  const [cmd, run, ...rest] = argv;
  const o = {};
  for (let i = 0; i < rest.length; i += 2) {
    if (!rest[i].startsWith('--') || rest[i + 1] === undefined) throw new Error(`bad argument: ${rest[i]}`);
    o[rest[i].slice(2)] = rest[i + 1];
  }
  return { cmd, run, o };
}

/** Roles only the lead writes; every other role is a helper and must report usage. */
export const LEAD_ROLES = ['check-cmd', 'task', 'lead'];
/** Statuses where no helper ran (or the driver already labelled it): tokens optional. */
export const TOKENLESS_STATUSES = ['parked', 'blocked', 'awaiting', 'waiting', 'usage-unknown', 'over-cap'];
/** What the CLI lets a helper row skip: usage-unknown is not among them, it still needs --why. */
const CLI_TOKENLESS = TOKENLESS_STATUSES.filter((s) => s !== 'usage-unknown');
export const UNKNOWN_PREFIX = 'tokens unknown: ';

/** Tokens, cost and note from the CLI options; throws the message to print. */
export function usageArgs(o) {
  const exempt = LEAD_ROLES.includes(o.role) || CLI_TOKENLESS.includes(o.status);
  const costUsd = o.cost === undefined ? null : Number(o.cost);
  if (costUsd !== null && !(costUsd >= 0)) throw new Error(`--cost must be a number of dollars, 0 or more, got "${o.cost}"`);
  const note = o.note ?? '';
  if (o.tokens === 'unknown') {
    if (o.role === 'usage') throw new Error('role usage needs --tokens N (a positive whole number); unknown is not allowed');
    if (!o.why || !o.why.trim()) throw new Error('--tokens unknown needs --why "<reason>"');
    return { tokens: null, costUsd, note: clean(`${UNKNOWN_PREFIX}${o.why.trim()}${note ? ` / ${note}` : ''}`) };
  }
  if (o.why !== undefined) throw new Error('--why goes only with --tokens unknown');
  if (o.tokens === undefined) {
    if (o.role === 'usage') throw new Error('role usage needs --tokens N (a positive whole number)');
    if (exempt) return { tokens: null, costUsd, note };
    throw new Error(`helper role ${o.role} needs --tokens N (what the helper reported) or --tokens unknown --why "<reason>"`);
  }
  if (!/^[1-9]\d*$/.test(o.tokens)) throw new Error(`--tokens must be a positive whole number (never 0), or unknown with --why; got "${o.tokens}"`);
  return { tokens: Number(o.tokens), costUsd, note };
}

function main(argv) {
  const { cmd, run, o } = parseArgs(argv);
  if (!run || !/^[\w.-]+$/.test(run)) throw new Error('usage: run-log.mjs init|row|strike <run> [...]; run is letters, digits, . _ -');
  const repo = o.repo ? resolve(o.repo) : REPO;
  if (cmd === 'init') { console.log(initRun({ repo, run })); return; }
  if (!o.task) throw new Error('--task is required');
  if (cmd === 'review-scope') { console.log(JSON.stringify(reviewScope({ repo, run, task: o.task, approved: o.approved !== undefined }))); return; }
  if (cmd === 'strike') { console.log(JSON.stringify(strike({ repo, run, task: o.task }))); return; }
  if (cmd !== 'row') throw new Error(`unknown command: ${cmd}`);
  if (!o.role) throw new Error('--role is required');
  if (!STATUSES.includes(o.status)) throw new Error(`--status must be one of: ${STATUSES.join(', ')}`);
  const { tokens, costUsd, note } = usageArgs(o);
  addRow({
    repo, run, task: o.task, role: o.role, status: o.status,
    tokens, costUsd, wallSec: Number(o.wall ?? 0), denials: Number(o.denials ?? 0),
    note, model: o.model ?? null, effort: o.effort ?? null, resolvedModel: o.resolved ?? null,
  });
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { main(process.argv.slice(2)); } catch (e) { console.error(`run-log: ${e.message}`); process.exit(2); }
}
