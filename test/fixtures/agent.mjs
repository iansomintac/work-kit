#!/usr/bin/env node
// A scripted stand-in for Claude Code or Codex. It reads the prompt on stdin (ignored) and acts by WK_ROLE:
//   planner  : defines the sample requirements, then (once approved) the sample tasks
//   builder  : builds WK_TASK correctly, unless FIXTURE_FLAKY names it (wrong on the first try) or FIXTURE_BROKEN does
//   reviewer : passes the review through the wk command line
// FIXTURE_CRASH=<task> kills the driving loop (its parent) mid-task, once, like a lost session.
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import * as W from '../../lib/work.mjs';
import { sampleDefinition, BUILD, write, WK } from '../helpers.mjs';

readFileSync(0, 'utf8');
const root = process.cwd();
const { WK_ROLE: role, WK_TASK: task, WK_ID: id, WK_ACTOR: actor } = process.env;
const commit = (msg) => {
  spawnSync('git', ['add', '-A'], { cwd: root });
  spawnSync('git', ['-c', 'commit.gpgsign=false', 'commit', '-q', '-m', msg], { cwd: root });
};
const marker = (name) => join(root, '.work', '.local', `fixture-${name}`);

if (role === 'planner') {
  const w = W.loadWork(root, id);
  const full = sampleDefinition(JSON.parse(JSON.stringify(w)));
  if (!w.requirements.length) { w.asks = full.asks; w.requirements = full.requirements; }
  else w.tasks = full.tasks.map((t) => ({ ...t }));
  W.saveWork(root, w);
} else if (role === 'builder') {
  if (process.env.FIXTURE_CRASH === task && !existsSync(marker('crashed'))) {
    write(root, '.work/.local/fixture-crashed', '');
    process.kill(Number(process.env.WK_DRIVER_PID || process.ppid), 'SIGKILL');
    process.exit(1);
  }
  const flakyFirst = process.env.FIXTURE_FLAKY === task && !existsSync(marker(`flaky-${task}`));
  if (flakyFirst) write(root, '.work/.local/' + `fixture-flaky-${task}`, '');
  if (process.env.FIXTURE_BROKEN === task || flakyFirst) write(root, 'src/greet.mjs', 'export const greet = (n) => `hi ${n}`;\n');
  else BUILD[task](root);
  commit(`${task} by ${actor}`);
} else if (role === 'reviewer') {
  spawnSync(process.execPath, [WK, 'review', task, '--pass', '--by', actor, '--note', 'fixture review'], { cwd: root, stdio: 'ignore' });
}
writeFileSync(1, `fixture ${role} ${task || ''} done\n`);
