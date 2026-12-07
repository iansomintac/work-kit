// The one continuation loop. `wk run` uses it with a process launcher (claude -p, codex exec, any command); the
// Yunagi Hours service uses it with its own session adapters. Nothing here keeps state in memory between steps: every
// step re-reads .work/<id>.json, so killing the loop at any point and starting it again continues the work.
import * as W from './work.mjs';

export const EXIT = { done: 0, owner: 2, stopped: 3 };

export const prompts = {
  builder: (w, t) => `${W.packet(w, t)}\n\nYou are the builder for this one task. Do it, commit it, and stop. Do not run wk verify or edit .work/: the driver verifies.`,
  reviewer: (w, t, actor) => `Independent review of task ${t} in initiative ${w.id} (you did not build it).\n${W.packet(w, t)}\n\nRead the change (git log and diff since ${w.base || 'the base'}). Then run exactly one of:\n  wk review ${t} --pass --by ${actor} --note "<why>"\n  wk review ${t} --fail --by ${actor} --note "<what is wrong>"`,
  decider: (w, n, actor) => `Initiative ${w.id} waits on decisions you may make yourself: ${n.decisions.map((id) => { const d = w.decisions.find((x) => x.id === id); return `${id} (${d.question})`; }).join('; ')}.\nChoose the option that best serves the requirements, then record each: wk decide <id> --choice "<choice>" --why "<one line>" --by ${actor}`,
  planner: (w, n) => `Plan initiative ${w.id} in .work/${w.id}.json, following the work skill: define done (asks, requirements with acceptance checks) before deriving only the tasks needed to meet it.\nIntent: ${w.intent}\nNow: ${n.reason}${n.errors?.length ? `\n${n.errors.map((e) => `- [${e.code}] ${e.msg}`).join('\n')}` : ''}${n.failing?.length ? `\nFailing acceptance: ${n.failing.join(', ')}: add tasks that trace the requirements these belong to.` : ''}\nEdit only the definition (asks, requirements, tasks), never state, evidence or approval. Stop when \`wk validate --id ${w.id}\` passes, or when the requirements are ready for the owner's approval.`,
};

/**
 * Drive an initiative until it is done or only the owner can move it.
 * @param {object} o
 * @param {string} o.root     repository root (holds .work/)
 * @param {string} o.id       initiative id
 * @param {(role: 'builder'|'reviewer'|'planner', prompt: string, env: Record<string,string>) => Promise<unknown>} o.runAgent
 *        start one fresh agent and resolve when it ends (its result is ignored: the checks decide)
 * @param {(line: string) => void} [o.log]
 * @returns {Promise<{code: number, last: object}>} code 0 done, 2 the owner must act, 3 stopped (parked, budget, stuck)
 */
export async function drive({ root, id, runAgent, log = () => {} }) {
  let planRounds = 0;
  let w = W.loadWork(root, id);
  const max = Number(w.budget?.max_iterations ?? W.DEFAULT_BUDGET.max_iterations);
  for (let i = 1; ; i++) {
    w = W.loadWork(root, id);
    const n = W.next(w);
    log(`[${i}] ${n.action}${n.task ? ` ${n.task}` : ''}: ${n.reason}`);
    if (n.action === 'done') return { code: EXIT.done, last: n };
    if (n.action === 'approve-requirements' || n.action === 'ask-owner') return { code: EXIT.owner, last: n };
    if (n.action === 'stop') return { code: EXIT.stopped, last: n };
    if (i > max) return { code: EXIT.stopped, last: { action: 'stop', reason: `budget: ${max} iterations` } };
    const env = { WK_ID: id, WK_TASK: n.task || '' };
    if (n.action === 'reconcile') {
      const rec = W.reconcile(w, { cwd: root });
      W.saveWork(root, w);
      log(`reconcile: ${rec.ok ? 'outcome met' : `failing ${[...rec.failing, ...rec.unfinished].join(', ')}`}`);
      continue;
    }
    if (n.action === 'decide') {
      if (++planRounds > 2) return { code: EXIT.stopped, last: { action: 'stop', reason: `decisions ${n.decisions.join(', ')} were not recorded` } };
      const actor = `decider-${i}`;
      await runAgent('planner', prompts.decider(w, n, actor), { ...env, WK_ROLE: 'planner', WK_ACTOR: actor });
      continue;
    }
    if (n.action === 'fix-plan' || n.action === 'gap') {
      if (++planRounds > 2) return { code: EXIT.stopped, last: { action: 'stop', reason: 'two planning rounds left the plan invalid' } };
      const actor = `planner-${i}`;
      await runAgent('planner', prompts.planner(w, n), { ...env, WK_ROLE: 'planner', WK_ACTOR: actor });
      w = W.loadWork(root, id);
      (w.log ||= []).push({ at: new Date().toISOString(), event: 'task-added', by: actor });
      W.saveWork(root, w);
      continue;
    }
    planRounds = 0;
    if (n.action === 'review') {
      const actor = `reviewer-${n.task}-${i}`;
      await runAgent('reviewer', prompts.reviewer(w, n.task, actor), { ...env, WK_ROLE: 'reviewer', WK_ACTOR: actor });
      w = W.loadWork(root, id);
      if (w.tasks.find((x) => x.id === n.task).state === 'review') { W.review(w, n.task, { by: actor, pass: false, note: 'the reviewer gave no verdict' }); W.saveWork(root, w); }
      continue;
    }
    // start or resume: one fresh builder, then the loop itself runs the check.
    const actor = `builder-${n.task}-${i}`;
    if (n.action === 'start') { W.start(w, n.task, { by: actor }); W.saveWork(root, w); }
    await runAgent('builder', prompts.builder(w, n.task), { ...env, WK_ROLE: 'builder', WK_ACTOR: actor });
    w = W.loadWork(root, id);
    const t = w.tasks.find((x) => x.id === n.task);
    if (t.state !== 'doing') { (w.log ||= []).push({ at: new Date().toISOString(), event: 'tamper', task: t.id, note: `builder left state ${t.state}; reset` }); t.state = 'doing'; }
    const v = W.verify(w, n.task, { cwd: root, by: 'wk' });
    W.saveWork(root, w);
    log(`verify ${n.task}: ${v.ok ? 'pass' : `fail (${v.reason})`} -> ${v.state}`);
  }
}
