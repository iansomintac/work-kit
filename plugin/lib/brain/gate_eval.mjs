import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { loadBrain } from './page.mjs';
import { gateTask } from './roadmap.mjs';
import { loadLedger } from '../ledger.mjs';

// Run gate tasks (bank shape: { task, expect, step }) against a brain; ok when the verdict
// matches and, for next / not-next, the matched step id matches too.
export function runGateTasks(brainRoot, ledgerDir, tasks, project = 'shared') {
  const brain = loadBrain(brainRoot);
  const ledger = loadLedger(join(ledgerDir, '..'));
  let areas = {};
  try { areas = JSON.parse(readFileSync(join(brainRoot, 'areas.json'), 'utf8')); } catch { /* none */ }
  return tasks.map(({ task, expect, step }) => {
    const g = gateTask(brain, project, task, { ledger, areas });
    const stepId = g.step ? String(g.step.id) : null;
    const needStep = expect === 'next' || expect === 'not-next';
    const ok = g.verdict === expect && (!needStep || stepId === String(step));
    return { task, expect, step, verdict: g.verdict, stepId, ok };
  });
}
