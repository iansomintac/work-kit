#!/usr/bin/env node
// Live acceptance: the sample initiative driven by a real agent, in a throwaway repository. Not part of `npm test`.
//   WK_LIVE=1 node test/live.mjs <evidence-dir> [--agent claude|codex|"<command>"] [--budget <usd>] [--parallel <n>]
// A real agent costs money, so claude and codex are refused unless WK_LIVE=1. The budget (default $1.00) is written
// into the initiative: the run stops when the agent's own cost reports reach it, and for claude each launch is also
// capped with --max-budget-usd. Writes run.log, state.json and live-results.json to the evidence folder.
import { spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import * as W from '../lib/work.mjs';
import { tempRepo, sampleDefinition, git, WK } from './helpers.mjs';

const [evid, ...rest] = process.argv.slice(2);
const opt = {};
for (let i = 0; i < rest.length; i += 2) opt[rest[i].replace(/^--/, '')] = rest[i + 1];
const agent = opt.agent || 'claude';
if (!evid) { process.stderr.write('usage: node test/live.mjs <evidence-dir> [--agent claude|codex|"<command>"] [--budget <usd>]\n'); process.exit(2); }
if (['claude', 'codex'].includes(agent) && process.env.WK_LIVE !== '1') {
  process.stderr.write(`live.mjs: ${agent} is a real agent and costs money; set WK_LIVE=1 to run it (budget $${opt.budget || '1.00'})\n`);
  process.exit(2);
}
mkdirSync(evid, { recursive: true });
const dir = tempRepo('wk-live-');
const wk = (args) => spawnSync(process.execPath, [WK, ...args], { cwd: dir, encoding: 'utf8', env: { ...process.env, WK_ROLE: '' } });
wk(['new', 'greet', '--intent', 'add a documented greet function']);
const w = sampleDefinition(W.loadWork(dir, 'greet'));
w.budget.max_cost_usd = Number(opt.budget || 1);
W.saveWork(dir, w);
git(dir, 'add', '-A'); git(dir, 'commit', '-q', '-m', 'plan');

const t0 = Date.now();
const run = wk(['run', '--agent', agent, ...(opt.parallel ? ['--parallel', opt.parallel] : [])]);
const secs = Math.round((Date.now() - t0) / 100) / 10;
const end = W.loadWork(dir, 'greet');
const check = wk(['check', '--rerun']);
const tasks = end.tasks.map((t) => `${t.id}:${t.state}`);
const pass = run.status === 0 && end.status === 'done' && check.status === 0;
let launches = 0;
try { launches = readdirSync(join(dir, '.work', '.local', 'logs')).length; } catch { /* none */ }
const result = { agent, pass, exit: run.status, secs, cost_usd: Math.round(W.spent(end) * 1e4) / 1e4, budget_usd: w.budget.max_cost_usd, launches, tasks, check_rerun: check.status === 0, repo: dir };
writeFileSync(join(evid, 'run.log'), `${run.stdout}${run.stderr}`);
copyFileSync(W.workPath(dir, 'greet'), join(evid, 'state.json'));
writeFileSync(join(evid, 'live-results.json'), `${JSON.stringify(result, null, 2)}\n`);
process.stdout.write(`${pass ? 'PASS' : 'FAIL'} ${JSON.stringify(result)}\n`);
process.exit(pass ? 0 : 1);
