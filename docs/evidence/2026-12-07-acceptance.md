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
| The tests can fail | pass | `tools/mutation.mjs`: 96/96 deliberate rule breaks caught (16 at the first acceptance; the rest added with each section below) |
| Migration from 0.1 | pass | v0.1 setup run into a throwaway home, then `install --claude`: old block replaced in place, the user's own text kept, plugin now 0.2.0, second run changes nothing |
| Owner accepts | **open** | R12 below: waiting on Ian |

Suite at the end of the day: `node --test test/*.test.mjs` → 99 tests, 99 pass, 0 fail, 0 skipped (39 at the first
acceptance; the rest added by the hardening, the reconciliation and the owner's review, each section below). Mutation
run: 96/96. `wk check --rerun` (both initiatives, every check re-run): passes.

## Efficiency against v0.1

| Measure | v0.1 | v0.2 | Kind |
|---|---|---|---|
| Plugin instructions in every session | ~1,192 tokens | ~526 tokens | projected (`claude plugin details`) |
| User-level method block in every session | 3,468 bytes (~870 tokens) | 3,217 bytes (~800 tokens; 2,544 before the routing lines of the reconciliation) | measured bytes; tokens ≈ bytes/4 |
| Hook processes on each Bash call | 3 (hard-rules 61 ms, delegate-nudge 54 ms, commit-health 51 ms) | 1 (`wk hook pre-tool`, 70 ms) | measured, mean of 20 runs each |
| Hook processes on each Read/Grep/Agent/Edit call | 1-3, plus a test run after each code edit (edit-tests, up to 60 s) | 0 | measured from hooks.json |
| Instruction tokens to run a 3-task complex initiative (lead skills + helper roles and their preloaded skills) | ~47k: talk-and-run, RUN-LOOP, brainstorming, writing-plans, subagent-driven-development for the lead; implementer (+TDD, verification) and checker (+verification) per task; plan-writer; final-reviewer | ~4k (~9k with brainstorming): `work` for the lead, implementer per task, planner prompts; checks run by `wk`, not a checker agent | projected from per-component costs |
| Agent launches for a 3-task complex initiative | 9 (plan-writer, plan reviewer, 3 implementers, 3 checkers, final reviewer) | 6 (2 planner, 1 plan reviewer, 3 builders; task reviews only where a task asks for one). 5 before the plan review was made a rule | v0.1 counted from RUN-LOOP; v0.2 measured (launch list in the in-process test) |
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

## Hardening merged from outcome-kit (same day)

A parallel Yunagi Hours session had built a second kit for the same goal (outcome-kit, branch
`claude/code-workflow-simplify-igie0y`). The owner chose one kit. Its strengths were carried into this loop rather than
kept beside it; `docs/design.md` "Running unattended safely" lists the rules. Tracked as `.work/merge-outcome-kit.json`.
Cost: $0 (scripted agents; this container runs as root, so the separate-user tests ran for real).

| Carried over | Shown by (`test/hardening.test.mjs`) |
|---|---|
| One run per initiative; a dead owner's lock is taken over | "lock: ...", "one driver per initiative ..." |
| No lost update when commands overlap | a `wk decide` made while a slow `wk verify` runs is kept |
| A builder is recorded before launch; killed runs are counted | a builder, a reviewer and a planner that each take the run down are stopped at the attempt budget |
| Clean environment for agents and checks | `GH_TOKEN`, `GITHUB_TOKEN`, `*_TOKEN`, `GIT_*` and unlisted names are absent in the agent and in the check |
| Separate worker user | a worker that tries to read the driver's file, write state, replace `.work/` and kill the driver is refused four times; the work completes |
| Parallel tasks within a limit | three independent tasks, never more than two builders at once; merged; no worktree or branch left |
| Watch-only mode | the state file is byte-identical before and after; nothing is started |
| Spend from the agent's own report | two launches at $0.25 stop a $0.50 budget |
| Protected files | a task that rewrites a protected file parks, and the outcome it produced is not accepted as done |
| Live harness | refuses a real agent without `WK_LIVE=1`; its plumbing passes with the scripted agent |

Watch-only mode was also run for real, against Yunagi Hours master c1820b05 with that project's goal written as a
draft initiative (`docs/work-kit/` in the Yunagi repository): `wk run --shadow` reported `next is
approve-requirements` and `unmet: G6.a, G6.b, G6.c, G7.a, G7.b, G7.c, G7.d, G8.a, G8.b, G8.c` (G1-G5 met), and the
file's hash was the same before and after.

Found while doing this, in the first acceptance's own work: the Codex preset used `--full-auto`, which Codex CLI
0.162.0 rejects (`error: unexpected argument '--full-auto' found`). It is now `--sandbox workspace-write`, and
`test/platforms.test.mjs` checks every preset flag against the installed tools.

### Second independent review

A fresh reviewer read the hardening and reproduced ten problems. All are fixed test-first, each with a mutation:

1. Parallel work whose commit failed was dropped and its task still marked verified. Now a failed attempt.
2. Separate-user mode broke planning and review (they write `.work/`). Now it builds only and says which step to run without it.
3. A repository with no commit charged every parallel task an attempt. Now built one at a time, no attempt counted.
4. A renamed protected file, or one with a non-ASCII name, slipped past the scope check. Fixed (`--no-renames`, no quoting).
5. The agent time limit did not end a step when the agent left a child running. The whole process group is now killed.
6. Only builders were crash-counted. Reviewers, planners and deciders are now.
7. A branch named like the loop's own, holding someone's commits, was deleted. It is now renamed to `backup/...`.
8. `*_PASSWORD`, `*_SECRET`, `*_API_KEY` and token-file names passed with a matching prefix. Now only when named exactly.
9. After a separate-user run, `wk` from a subfolder could not find the checkout. Fixed.
10. Spend of an agent killed at its time limit is not counted. Recorded as a limit in `design.md`; not fixed.

It found shadow mode, the builder crash count, the absence of nested locks and the atomic write sound, and could not
make the stale-lock takeover fail in 150 multi-process rounds (a narrow race remains possible; in `design.md`).

### A reader with fresh eyes on the definition of done

Before the merge's tasks were verified, a fresh agent that saw none of the session read only
`.work/merge-outcome-kit.json` and the files it names. It found, among others: the separate-user check passed on a
machine where the real test is skipped (now both tests must run, and CI runs the gate as root); three requirement
clauses no assertion backed (assertions added); six tests no requirement claimed (requirements extended, two added);
and no requirement about retiring outcome-kit (now the owner's decision D1 there). The step is now in the `work`
skill for complex work. The idea is from google/elephant-goldfish-model (Apache-2.0), which publishes no evaluation;
this one run is the only measurement behind adopting it.

The builder brief gained one sentence from DietrichGebert/ponytail (MIT): reuse what the codebase, the standard
library or an installed dependency already has before writing new code, and say what was skipped. Its author's
benchmark (39 tasks, 5 runs each, self-run, harness published; `benchmarks/results/2026-10-07-agentic.md` there)
reports less code and fewer tokens with it; that was not reproduced here, because it needs live model runs.

Not done: no run against a live model (the two presets, the allowlist with real credentials, a real agent as the
separate user). `test/live.mjs` is ready for that; it spends, so it waits for the owner.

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
  one live acceptance run). `wk next` in this repository shows them. (Since answered: D2 on 2026-12-07 and D1 on
  2026-12-08, both yes; T12 is still the owner's.)

## What the first CI run under root found (same day)

Commit 73a92cc was the first whose CI ran `wk check --rerun` as root, so that the separate-worker-user check (M6.a)
really runs instead of being skipped. It failed there and passed here: `merge-outcome-kit/T6: check fails now (exit 1)`.
Reproduced here by running the same test from a copy of the kit inside a folder the worker user cannot enter: the
scripted agent lived in the checkout, the worker user could not reach it, and each task was charged an attempt for an
agent that never ran. Two changes, test first:

- The test now runs its scripted agent from a copy any user can read, so it no longer depends on where the checkout is.
- An agent that cannot be started (not installed, or not runnable by the user it runs as) now stops the run with
  `the agent could not be started: ...` and counts nothing against the task (new test, new mutant).

`wk check --rerun` also prints the last lines of a check that fails on re-run, so the next CI failure names its cause.

## Reconciliation against the owner's second brief (same day)

`docs/reconciliation.md` compares the brief ("ultimate agentic engineering framework") with what existed, with the
research behind it. It was written and sent before any change. Four gaps were closed test-first, each with a mutant:

| Gap | Seen as | Now |
|---|---|---|
| Talk is not permission to build; route by kind of request | no such rule in the method | six lines in the always-loaded block; a test keeps every skill it names real and the block within 520 words |
| Work that is not needed | nothing ran a task's check before spending an agent on it | the check runs first: already met costs no agent; otherwise the failing result is kept, so a fix is seen failing, then passing |
| A failing agent charged to the task | measured: an agent printing "usage limit reached" and exiting 1 gave `TA:parked:2 TB:parked:2 TC:parked:2` | not counted; wait, retry, stop after three in a row; nothing parked |
| Run state left uncommitted | measured: `git status` after a finished run showed `M .work/greet.json` | committed after each step; `--push` sends the branch (never the default branch); a fresh clone finishes a run killed on another machine |

A fresh reviewer then reproduced six defects in those four changes (two serious, both in `--push`: it ran git hooks the
worker could write as the driver, and it pushed a default branch not named main or master). All six are fixed
test-first with a mutant each: 74 tests pass, 51/51 mutations caught.

Not done, and not claimable: any run with a real model. Requirement R18 (the live acceptance set) is in the plan as
a must, behind decision D2 (spend), so `wk next` on this initiative now ends at the owner for D1, D2 and T12.

## Hardening after the owner's review (same day)

The owner read the reconciliation, kept the simplified design and raised seven concerns before any live trial (asks
A20-A26, requirements R19-R25 in `.work/universal-standard.json`). Each row is a test in `test/`, run with the
scripted agent, as root where it says so. Cost: $0; no model was called.

| Concern | What was true before | What the tests show now |
|---|---|---|
| 1 Is each task necessary | A task only had to point at a requirement | Complex work: a task without a one-sentence reason fails `validate`; a task repeating another (same requirements, same check) fails; a task whose requirement already passes every acceptance check is not built and goes back to the plan; no task starts until someone other than the planner has reviewed the plan as written, and a rejected plan is corrected first (tests "complex work: each task says why", "complex work: a reader who did not write the plan", "a task whose requirement already passes", "a rejected plan is corrected"). An omitted requirement was already caught ("detects a missing requirement") |
| 2 Names against authority | An agent could run `wk approve --by <owner>` | Under a separate worker user: `wk approve` as the owner, `wk review` as another reviewer, `wk decide` as the owner with its role cleared, and a forged state file committed to git all change nothing; the loop's file stands ("separate worker user: the builder cannot touch state"). Without that user a name is a label, and the design says so |
| 3 Isolation and continuity | Separate-user mode built only; it stopped for planning, review and decisions | A whole complex initiative runs under the separate user: requirements, the owner's approval, a plan rejected by its reviewer, corrective planning, a decision the agent may make (recorded) beside one only the owner may (left open), a failed task review, its repair, reconciliation; the state file is never the worker's ("under a separate worker user: a whole complex initiative"). Agents hand results to the loop in a file; a link, an oversized file or a field that role may not write is refused ("agents hand results to the controller") |
| 4 Protected verification | Checks were pinned; the tests they run were protected only on the builder's machine | A committed change to a protected test fails `wk check` on a fresh clone although the check still passes, and a clone too shallow to compare fails too ("CI on a fresh clone"); a swapped check command, hand-marked state and an unreconciled done already failed ("checks are pinned", "integrity (CI)"); the CI template runs work-kit from its own repository, not from the pull request ("the CI gate runs work-kit from its own repository") |
| 5 Recovery | Restartable, but nothing restarted it; a second machine was undefined | Measured first: with the driver killed (`kill -9`) its builder kept running and the next run started a second builder on the same task beside it (trace `start T0, start T0, end T0, end T0`). Now the next driver stops what the dead one left before starting anything ("a builder left running by a killed driver"). The same command from a timer finishes a killed run and does nothing once done ("a timer that just runs wk run again"); a machine behind the remote stops before starting anything ("one host drives a branch") |
| 6 Efficiency | 5 skills, one state file | Unchanged: 5 skills, 3 helper roles, no new store or session; the always-loaded method is still within 520 words. One launch was added to a complex initiative: the plan reviewer |
| 7 Pilot | One managed case, never run | `test/live.mjs`: six cases, three arms, graders the agent never sees. Dry mode proves each grader fails untouched and spoiled work and passes a right answer, and runs the managed arm and the kill-and-restart on the scripted agent: 18 of 18 ("live pilot"). A real tool is refused without `WK_LIVE=1` and `--ceiling`. Proposal and budget: `docs/pilot.md` |

The plan for this work was itself put through the new rule. Two independent readers failed it (twelve findings,
nine then three: weak acceptance checks, a check-only task, a decision step missing from the separate-user test);
the plan and the test were corrected and a third reader passed it. Every review is in the state file's log.

The contract also stopped its own author. One correction strengthened an acceptance check (R18.a) that had been
pinned when work started; `wk check --rerun` failed with "acceptance R18.a changed after work started; the owner
re-pins". The pinned check was put back and the stronger one added beside it as R18.b (adding is always allowed);
a fourth reader then failed that check for counting rows over the whole file instead of under each tool's heading,
and it was fixed again. A fifth reader passed it. Five plan reviews in all: three
failed, two passed.

An independent reviewer (a fresh session given the diff and told nothing of its merits) then reproduced ten defects
in these changes. One was serious: under a separate worker user, a worker could leave a named pipe where its result
file belongs and the driver would wait on it forever, beyond the reach of its time limit. The others: a proposal
with fields of the wrong type left a state file nothing could read again; root running `wk check` by hand in a
worker-owned checkout ran the worker's git settings as root; a task sent back as not needed kept the pin on its
check and could go round until the iteration limit; a plan review was not tied to the requirements it was read
against; tasks built side by side could include one the review had not seen (a crash); the leftover-agent cleanup
could signal an unrelated process where `ps` is missing; a push refused by the remote's own hook was reported as
another machine driving the branch; the reviewer-is-not-the-planner rule was beaten by a capital letter; and the
pilot harness counted a launch that was killed before reporting as free. All ten are fixed, each with a test and a
deliberate break. Reading Codex's documentation for one of them also showed its sandbox makes the checkout's `.git`
read-only, where the result file had been put: under Codex no planner or reviewer could have reported. It is under
`/tmp` now, which that sandbox does allow (https://learn.chatgpt.com/docs/agent-approvals-security).

Suite: `node --test test/*.test.mjs` → 95 tests, 95 pass, 0 fail, 0 skipped (as root). Mutation run:
78/78 deliberate breaks caught (79/79 once the pilot's plan sign-in mode was added). The first runs with a real model
came later the same day: four launches (`docs/evidence/2026-12-07-live-stage1.md`), then 23 more, which found and
fixed three faults in the managed run (`docs/evidence/2026-12-07-live-stage2.md`), then 16 on Codex, all passing
(`docs/evidence/2026-12-07-live-stage3.md`), then a complex case with real judges on Claude, 13 launches
(`docs/evidence/2026-12-08-live-complex.md`); 97 tests and 90/90 after them, and 93/93 once two reviews before the
merge had found four faults in how the loop commits a builder's work (fixed, `docs/design.md`); 99 tests and 96/96
after the rule of 2026-12-09 that stops a plan review nothing satisfies (`docs/evidence/2026-12-09-live-worker-user.md`). All live rows:
`docs/evidence/live-acceptance.md`. Everything else in this file is
scripted.

## The owner's acceptance, 2026-12-09

Ian, in the session of 2026-12-09: "Yes" to "Mark your acceptance in work-kit's record, with these four limits
noted, through a small pull request to main?", after asking whether the lead would call 0.2 done with the limits
and being told yes, with these four:

1. The complex case has not finished on Codex: its plan reviewer refused every plan it was shown. The rule that
   stops for the owner after three refusals in a row is tested with a scripted reviewer, not against Codex.
2. Under the separate worker user, a real model has planned and built; a code review, its repair and an agent's
   decision have not been run under it with a real model.
3. Not shown at all: Windows, a usage limit met in the middle of a run, a restart from a scheduler.
4. The cost figures are one trial per cell, and the pilot's own test failed once on a busy machine without a cause
   being found (it passed in nine repeats, and in CI).

Recorded with `wk approve R12.look --by ian`. The live results (`R18.look`: pass rate, cost and time for each
arm) were put in front of him the same day as one table, taken from `live-acceptance.md`, with the question "Tick
the live-results sign-off in your name, and merge pull request 5 ...?"; his answer was "Yes"
(`wk approve R18.look --by ian`). `wk reconcile` then marked the initiative done. Still the owner's outside this file: the `v0.2.0` tag, and the two
repository settings (`migration.md`).

