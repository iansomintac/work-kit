# Acceptance results: work-kit 0.2 (2026-12-07)

Branch `claude/work-kit-universal-standard-2hbm7w`. Environment: Linux cloud container, Node 22.23, Claude Code
2.1.337, Codex CLI 0.162.0. Cost: $0 in model calls for every result below (scripted fixture agents, CLI commands
that make no model call). **Measured** = a command run here; **projected** = Claude Code's own token estimate
(`claude plugin details`), a proxy for context use, not a measurement of a session.

## Acceptance results

| Definition-of-done item | Result | How it was shown |
|---|---|---|
| Same method across Claude Code, Codex, Yunagi Hours | pass | Same initiative, same end state (3 tasks verified, both acceptance checks passing) through `wk run` (the `claude -p` / `codex exec` path), `drive()` in process (the Yunagi path) and an interactive session continued by the Stop hook (`test/conformance.test.mjs`, 3 tests) |
| Installs and is discovered in both tools | pass | Claude: `claude plugin validate` passes; installed at user scope, `plugin details` lists 5 skills, 3 agents, 3 hooks. Codex: the same plugin installs from the same marketplace; `codex debug prompt-input` shows all 5 skills and the method block from `~/.codex/AGENTS.md` (`test/platforms.test.mjs`, real CLIs, nothing skipped) |
| Simple edits stay simple | pass | No state file, both hooks silent, `wk check` passes on a repository with no `.work/` (test "simple changes stay simple") |
| Complex multi-session initiative | pass | Complex tier: planner defines requirements, loop stops for the owner's approval (exit 2), the run is killed mid-task (SIGKILL), a new process resumes the half-done task and finishes; `wk check --rerun` passes (test "process driver") |
| Detects missing requirements | pass | An ask no requirement covers fails `validate` (`missing-requirement`); in this initiative's own plan it caught R12 having no task (below) |
| Rejects unjustified work | pass | A task tracing nothing fails `validate` and `start` refuses it; a prerequisite must name its why and be depended on |
| Enforces dependencies | pass | `start` refuses a task whose dependencies are unverified; cycles fail `validate` |
| Recovers from interrupted execution | pass | A task left `doing` is returned first as `resume` (unit test and the SIGKILL scenario) |
| Prevents false completion | pass | All tasks verified but an acceptance check failing → not done, `next` says `gap`; CI `integrity` rejects hand-marked state, a swapped check and an unreconciled done |
| Reconciles unfinished goals | pass | `reconcile` re-runs every must acceptance; the gap is closed by a new traced task, then done |
| No long-running chat is the sole continuation | pass | `next()` is a pure function of the committed file; the loop is restartable; the Stop hook, `wk run`, a new session or the Yunagi service can each continue |
| The tests can fail | pass | `tools/mutation.mjs`: 16/16 deliberate rule breaks caught by at least one test |
| Migration from 0.1 | pass | v0.1 setup run into a throwaway home, then `install --claude`: old block replaced in place, the user's own text kept, plugin now 0.2.0, second run changes nothing |
| Owner accepts | **open** | R12 below: waiting on Ian |

Suite: `node --test test/*.test.mjs` → 39 tests, 39 pass, 0 fail, 0 skipped. Mutation run: about 90 s.

## Efficiency against v0.1

| Measure | v0.1 | v0.2 | Kind |
|---|---|---|---|
| Plugin instructions in every session | ~1,192 tokens | ~526 tokens | projected (`claude plugin details`) |
| User-level method block in every session | 3,468 bytes (~870 tokens) | 2,544 bytes (~640 tokens) | measured bytes; tokens ≈ bytes/4 |
| Hook processes on each Bash call | 3 (hard-rules 61 ms, delegate-nudge 54 ms, commit-health 51 ms) | 1 (`wk hook pre-tool`, 70 ms) | measured, mean of 20 runs each |
| Hook processes on each Read/Grep/Agent/Edit call | 1-3, plus a test run after each code edit (edit-tests, up to 60 s) | 0 | measured from hooks.json |
| Instruction tokens to run a 3-task complex initiative (lead skills + helper roles and their preloaded skills) | ~47k: talk-and-run, RUN-LOOP, brainstorming, writing-plans, subagent-driven-development for the lead; implementer (+TDD, verification) and checker (+verification) per task; plan-writer; final-reviewer | ~4k (~9k with brainstorming): `work` for the lead, implementer per task, planner prompts; checks run by `wk`, not a checker agent | projected from per-component costs |
| Agent launches for a 3-task complex initiative | 9 (plan-writer, plan reviewer, 3 implementers, 3 checkers, final reviewer) | 5 (2 planner, 3 builders; reviews only where a task asks for one) | v0.1 counted from RUN-LOOP; v0.2 measured (launch list in the in-process test) |
| Sessions that must stay alive | 2 (talk, then a lead that hands off near 400k tokens) | 0 (any session or process continues from the file) | design; v0.2 shown by the SIGKILL test |
| Bookkeeping commands per task | 3 run-log rows written by the lead (build, check-cmd, checker) | 0 (the loop records evidence) or 2 in a session (`wk start`, `wk verify`) | counted from RUN-LOOP / measured |
| Verified throughput, fixture | not measurable (no machine-checked verified state) | 3 of 3 tasks verified and the outcome reconciled in 1.3 s of loop time, including a crash and resume | measured |
| Human interventions | 118 waits on the owner of 253 stops in a 24-hour Yunagi run (audit) | 1 per complex initiative (requirement approval) plus only owner-only decisions, which block only their own tasks | audit vs design; not a like-for-like run |
| Components | 148 files; 13 skills, 5 agents, 14 hook entries on 7 events, 4 state stores | 79 files; 5 skills, 3 agents, 3 hook entries on 3 events, 1 state store | measured (`docs/inventory.md`) |

Not measured: tokens and dollars of real sessions on either tool, before or after. That needs live runs (decision D2
below); the projected figures are Claude Code's estimates of instruction size, not of a whole session.

## Independent review

A fresh reviewer that did not build the code read `lib/work.mjs`, `lib/driver.mjs`, `bin/wk` and
`install/install.mjs` and reproduced three problems. Each was fixed test-first, and two of them now have a mutation
in `tools/mutation.mjs` too:

1. A task waiting on a *reversible* decision stopped the run as if only the owner could answer. Now `next()` returns
   `decide` for decisions the agent may make, and `ask-owner` only for owner-only kinds.
2. Weakening an acceptance or task check after work started (for example to `true`) let `reconcile` and
   `wk check --rerun` pass. Checks are now pinned when work starts. A changed pinned check blocks `reconcile` and fails
   CI until the owner re-pins with `wk approve checks`. Tampering with the pins themselves is the remaining gap, so
   `migration.md` adds CODEOWNERS on `.work/`.
3. A builder inside `wk run` could run `wk verify` itself, which used up two attempts in one step. Builders are now
   refused `verify`, `review`, `approve`, `reconcile`, `reopen` and `start`.

It found no endless-loop path in the Stop hook or the driver, no task starting ahead of its dependencies, and no
installer path that loses text outside the marked block.

## This initiative, run through work-kit itself

`.work/universal-standard.json` in this repository tracks this work as a complex initiative: 13 asks (12 deliverables
or definition-of-done items, 1 excluded with its reason), 12 requirements each with an acceptance command or, for R12,
the owner's look, and 12 traced tasks. What happened:

- The first `wk validate` failed: R12 (owner acceptance) had no task. Added T12; valid.
- The requirements were approved under a recorded delegation (decision D0, `authority.agent_may`) because they
  transcribe the owner's written list; R12 keeps final acceptance with the owner. Twice, editing R11's check (13 → 14 → 16
  mutations) voided that approval automatically. Each time it was re-approved and logged, and T11 was verified again
  against the new check. These tasks started before pinning existed, so their checks are not pinned.
- T1-T9 and T11 verified by their own acceptance commands. T10 (this file) was started by a loop before the file
  existed, failed twice and parked, blocking T12: the two-strike rule working on its author. That exposed a missing
  operation, a sanctioned way to restart a parked task once its cause is fixed; `wk reopen` was added test-first (one
  reopen per task for an agent, then the owner), and T10 was reopened with that reason.
- Open for the owner: T12 / R12 (accept or name what is missing), D1 (merge to main and tag a release), D2 (spend on
  one live acceptance run). `wk next` in this repository shows them.
