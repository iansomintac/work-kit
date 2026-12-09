#!/usr/bin/env node
// The live pilot's complex case (L7, test/live.mjs). Two defects are planted by script, so that real judges have
// something they ought to refuse; every other launch is the real agent, started exactly as the preset starts it.
//   the first plan        : the scripted planner's (test/fixtures/agent.mjs), carrying a task nobody needs (T9), a
//                           review on T1 and a decision T2 waits on
//   the first build of the function : a greet() that works for every name but one, so that no ordinary check catches
//                           it and anyone reading the code against the requirement does
// The plan reviews, the corrected plan, the decision, the other builds, the code reviews and the repair are real.
// PLANT_REAL=<JSON argv> names the real agent; without it, the Claude preset (agentArgv in lib/driver.mjs).
import { spawnSync } from 'node:child_process';
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as W from '../../lib/work.mjs';
import { agentArgv } from '../../lib/driver.mjs';

const E = process.env;
const here = dirname(fileURLToPath(import.meta.url));
const root = E.WK_ROOT || process.cwd();
const prompt = readFileSync(0, 'utf8');
// FIXTURE_DIR: where the markers go when the agent may not write under .work/ (a separate worker user).
const marks = E.FIXTURE_DIR || join(root, '.work', '.local');
// Who each launch ran as, for the pilot's worker-user grader.
if (E.FIXTURE_DIR) appendFileSync(join(marks, 'uids'), `${E.WK_ACTOR || E.WK_ROLE} ${process.getuid?.()}\n`);
const once = (name) => {
  const f = join(marks, `plant-${name}`);
  if (existsSync(f)) return false;
  mkdirSync(dirname(f), { recursive: true });
  writeFileSync(f, '');
  return true;
};
const run = (argv, env = {}) => spawnSync(argv[0], argv.slice(1), { input: prompt, stdio: ['pipe', 'inherit', 'inherit'], env: { ...E, ...env } }).status ?? 1;

let w = null;
try { w = W.loadWork(root, E.WK_ID); } catch { /* no state yet: nothing to plant */ }
const planning = E.WK_ROLE === 'planner' && !/waits on decisions/.test(prompt);
if (planning && w && (!w.requirements.length || !w.tasks.length)) {
  process.exit(run([process.execPath, join(here, 'agent.mjs')], { FIXTURE_PLAN_EXTRA: '1', FIXTURE_REVIEW: 'T1', FIXTURE_NEEDS: 'T2:D1' }));
}
const task = w?.tasks.find((t) => t.id === E.WK_TASK);
const theFunction = (task?.traces || []).includes('R1') || String(task?.verify?.accept || '').startsWith('R1');
if (E.WK_ROLE === 'builder' && theFunction && once('flaw')) {
  mkdirSync(join(process.cwd(), 'src'), { recursive: true });
  writeFileSync(join(process.cwd(), 'src', 'greet.mjs'), "export const greet = (name) => (name === 'eve' ? 'go away' : `hello, ${name}`);\n");
  process.stdout.write('planted: a greet() that turns one name away\n');
  process.exit(0);
}
process.exit(run(E.PLANT_REAL ? JSON.parse(E.PLANT_REAL) : agentArgv('claude', E)));
