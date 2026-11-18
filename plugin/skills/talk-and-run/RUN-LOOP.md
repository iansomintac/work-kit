# The lead's run loop

How the lead runs a plan, in the simplest parts that work. Do not over-engineer it.

The lead keeps the plan, the progress log and ~10-line summaries. It stops only for the owner, with a push notification.

## 1. The plan

`docs/superpowers/plans/<date>-<topic>.md`, written by the `plan-writer` agent. Header lines: `Done:`, `Suite: <full-suite command>`,
`Data:`, `Spend:`. Then `## Global Constraints` (the only project rules a worker is handed) and `### Task N: <title>` sections,
N a whole number. Per task: ``Check: `<command>` `` with its `Expect: <text>` line; optional `Depends: N[, M]`,
`Timeout: <n>m`, `Look: true`, `Captures: <paths>`, `Paid: $<amount>`. At most ~8 steps a task, exact files, a check that
runs only that task's tests.

## 2. One task per fresh worker, one PR each

- The lead picks the next ready task, starts a fresh worker with a short brief (goal, files, check command, the plan's Global
  Constraints) and does not reuse a worker for a second task. A task's own subagents (`implementer` on Haiku or Sonnet,
  `checker`) stay inside the worker.
- The worker tests first, commits on its own `claude/` branch, runs its check, pushes, opens **its own PR to the default branch** and ends
  its turn. Its report is the file the packet names (at most 10 lines: done, evidence paths, PR, next).
- Builders: aim 3, never over 5 at once. A retry gets one fresh worker told
  `PREVIOUS ATTEMPT FAILED: <reason>`; a second failure parks the task, and a task depending on it is blocked. The run goes
  on with the rest. A parked task may get one debug round by a fresh agent (`systematic-debugging`); never edit the failing
  check or a guard to get a pass.
- CI minutes: a worker opens its PR as a **draft** and pushes **once per task**; the lead marks it ready only when it is about to merge, because CI skips drafts.
- A separate cloud session (rather than a subagent) only for heavy compute, a step over ~2 hours, or real parallel big work.

## 3. Merge: GitHub decides

Required GitHub checks green + review = merge. Nothing else gates.

- The required checks are the ones the repository's branch protection names; no force-push, no push to the default branch. The lead runs the full suite once on the result, then merges, within what the owner has granted. Anything outside that stops for the owner.
- A builder never edits an existing test, the done list or a guard to get a pass: if a test is wrong, say so in the report, and the lead opens a separate change the owner merges after reading.
- Review is a fresh `checker` or `final-reviewer` agent on the diff (never the builder) and `/code-review` before the merge.
- Back up the target branch's remote tip to `backup/<target>-before-<branch>-<date>` before a merge.

## 4. Look changes wait for the owner

Anything that changes how the result looks (art, layout, `Look: true` tasks) opens as a **draft PR** and stays draft until the owner says it is right.

- The worker takes captures after the page has fully loaded, puts them in the PR body, and has a fresh reviewer open every frame once: `reject: <measured reason>` goes back to the worker; `pass-to-owner` goes in the PR body. The reviewer never approves; acceptance is the owner's.
- The lead shows the owner the captures and lists the draft in its summary. The owner marks it ready, or says what is off. A draft is never merged or auto-merged by anyone else.

## 5. Progress log

`.kit/runs/<run>/progress.md`, written only through `${CLAUDE_PLUGIN_ROOT}/bin/run-log.mjs` (`init`, `row`, `strike`):

```
node "${CLAUDE_PLUGIN_ROOT}/bin/run-log.mjs" row <run> --task N --role <build|check-cmd|checker|review|task|lead|usage> --status <status> \
  [--tokens <N|unknown> [--why TEXT]] [--cost USD] [--note TEXT]
```

The lead writes one row per helper run; helpers write none. Tokens are what the Agent tool reports (`subagent_tokens`); a tool
that reported nothing gets `--tokens unknown --why "<reason>"`, and the lead later adds `--role usage --tokens N`. Usage nobody
measured is `not measured`, never 0. Statuses: `done`, `fail`, `parked`, `blocked`, `awaiting`. Times are written in UTC.
Review fix rounds are capped at 2 and are not strikes. The number lives in one place, `REVIEW_CAP` in `run-log.mjs`; a third fix round needs the owner's approval.

## 6. Hand-off

Near its context limit (about 400000 tokens) the lead finishes the current task, writes
`.kit/resume/<job>.md` with the run name and progress log path, commits, pushes and stops. A fresh lead skips `done` and `parked`
tasks.


## 7. Summary for the owner

The owner reads one summary a day, written by the lead: decisions for the owner first (look calls waiting on drafts, spend above the agreed cap, merges outside what was granted), then merged PRs, failed or parked PRs, drafts waiting for a look, decisions made for him with how to undo each, and money spent. Workers send the owner nothing; the lead reads their reports.
