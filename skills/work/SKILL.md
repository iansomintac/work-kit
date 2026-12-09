---
name: work
description: The work-kit method for taking an authorized implementation request to verified completion. Use for any change bigger than one obvious edit - when a request has several parts, spans sessions, needs requirements, a plan, task tracking, continuation after an interruption, or a decision about whether work is really done. Drives the `wk` command and the .work/<id>.json state file.
---

# work: from request to verified outcome

One loop at every size: understand intent → define done → inspect current state → identify gaps → derive necessary
work → validate coverage → execute → verify → integrate → reconcile → continue. The size decides how much of it is
written down, not whether it happens.

`wk` is on PATH in Claude Code when the plugin is enabled. Elsewhere run `node <work-kit>/bin/wk` (the installer
prints the path). `wk help` lists every command.

## 0. Size the request

| Size | When | What exists |
|---|---|---|
| Simple | one obvious change, one session, nothing to decide | nothing: change, run the proving check, report it |
| Standard | several steps or files toward one goal | `.work/<id>.json`: requirements, tasks, evidence |
| Complex | several sessions or areas, ambiguity, irreversible effects | the same, and the owner approves requirements before tasks |

If a simple change grows (a second area, an open question, a failing check you do not understand), stop and create the
initiative; nothing done so far is lost.

## 1. Understand intent

`wk new <id> --intent "<the request, verbatim>" [--tier complex] [--owner <name>]`. Split the request into `asks`: one
per thing the requester asked for, in their words. Missing facts: find them by targeted search and cite them; ask the
owner only what only the owner can answer (one question, with your recommendation).

## 2. Define done (before any task)

Write `requirements` in `.work/<id>.json`. Each has an id, `must` (true unless optional), one-sentence `text`, and
`accept`: observable checks.
- `{"id": "R1.a", "run": "<command that exits 0 only when true>", "expect": "<optional regex on output>"}`
- `{"id": "R1.look", "human": "<what the owner looks at>"}` only for taste or look: everything checkable runs.
Every ask lists the requirements that cover it (`covered_by`) or says why it is excluded (`excluded`). A check must be
able to fail: before relying on it, see it fail on the current code where the gap exists.

Complex: run `wk validate`. Then give the definition to a reader who saw none of the conversation (a fresh agent, the
`reviewer` role): it reads only `.work/<id>.json` and the files that names, and lists unstated assumptions, asks not
really covered, and checks that could pass while their requirement is false. Fix what holds. Then show the owner the
asks and requirements, and get `wk approve requirements --by <owner>` (or a standing delegation in
`authority.agent_may`). Changing them later voids the approval automatically.

## 3. Inspect current state and identify gaps

Read only what bears on the requirements. For each requirement decide: already met (`"gap": false`; reconcile still
checks it) or a gap. Put numbers in requirements from a read-only probe of the real data, not from memory.

## 4. Derive the necessary work

Add `tasks`, each with `id`, `title`, `traces` (requirement ids) or `prereq_for` + `why`, `depends`, and `verify`
(`{"run": ...}`, `{"accept": "R1.a"}` or `{"human": ...}`). Optional: `files`, `detail`, `review: true` (needs an
independent reviewer), `needs: ["D1"]` (waits on a decision). A task is the smallest change with its own passing check
that a fresh agent can finish from its packet (`wk packet <task>`). No fixed step count: split when a task cannot be
verified by one check, or when its packet needs more context than the task itself.

Complex work: every task that serves a requirement also carries `why`, one sentence on why the requirement needs
it ("R3 mentions it" is not a reason; "R3's check reads this file" is). Then someone who did not write the plan
reads it against the requirements and records `wk review-plan --pass|--fail --by <name> --note "finding; finding"`:
no task starts before that, and a task changed afterwards needs it again. Three plans refused in a row go to the
owner, who accepts the plan (`--pass`), sends it back once more (`wk review-plan --again --by <owner>`) or says what
to change (`--fail --note`).

## 5. Validate coverage

`wk validate` must pass: every ask covered, every must requirement testable and either met or traced by a task, every
task justified, dependencies acyclic and in order. It is what rejects unjustified work and detects missing requirements:
fix the plan, never the validator. It also refuses a task that repeats another (same requirements, same check) and,
in complex work, a task with no `why`.

## 6. Execute, verify, continue

Loop on `wk next`:

| next | do |
|---|---|
| `start T` / `resume T` | `wk start T` (it runs the check first: already passing means already met, nothing to build; a requirement that already passes without the task means the task is not needed, and it goes back to the plan), build (test first for code), commit, then `wk verify T` |
| `review-plan` | complex work: a different agent reads the plan against the requirements, then `wk review-plan` |
| `decide D` | a decision a task needs that you may make: choose, `wk decide D --choice ... --why ...`, continue |
| `review T` | a different agent reads the change and runs `wk review T --pass/--fail --by <name>` |
| `reconcile` | `wk reconcile`: re-runs every must acceptance check; done only if all pass |
| `gap` | the task list finished but the outcome did not: add traced tasks for the failing acceptance |
| `fix-plan` | the plan has problems (listed): fix the definition |
| `approve-requirements`, `ask-owner` | stop for the owner; keep doing anything that does not depend on it |
| `stop` | parked (two failed attempts), budget or stuck: report what and why |
| `done` | report the reconciliation evidence |

`wk verify` runs the check itself and records commit, exit code and output hash. Once work starts, the checks are
pinned: weakening one later (say, to `true`) blocks `reconcile` and fails CI until the owner runs `wk approve checks`. A failure counts an attempt; the
second parks the task and blocks its dependants, while independent tasks continue. On a retry the packet carries
`PREVIOUS ATTEMPT FAILED: <reason>`: change approach. A parked task gets one debugging round
(`systematic-debugging`) by a fresh agent; if it finds and fixes the cause, `wk reopen <task> --why "<cause>"` restarts
the task (once; a second reopen is the owner's). Otherwise it goes to the owner.

Unattended: `wk run --agent claude|codex|"<command>"` runs the same loop with one fresh agent per step and stops only
for the owner, a park or the budget. Killing it loses nothing: run it again (a task whose builder takes the run down
twice is parked). `--parallel <n>` builds independent tasks at once, each in its own git worktree. `--shadow` only
reports what would run and which acceptance checks are unmet. One run per initiative at a time; agents and checks get
a clean environment (`--env-pass NAME,PREFIX_*` adds names). An agent that fails before changing anything (a usage
limit, say) costs the task nothing: the run waits, retries, then stops. State is committed after each step; `--push`
also pushes the branch, so another machine or a scheduled cloud run can continue. Inside a run, agents never write
state: each leaves its result in the file its prompt names (`WK_OUT`) and the loop records it, and the loop commits
what a builder could not. To have a run restart by itself,
run the same command from a timer on one host (`*/10 * * * * cd <checkout> && wk run --id <id> --push`): a tick
that finds a live run, nothing to do, or a wait for the owner does nothing.

## 7. Integrate

One branch and one pull request per initiative, with `.work/<id>.json` in it. CI runs `wk check --rerun`: state that
evidence does not back, or a check that no longer passes, fails the build. Merging to the default branch, deploys,
publishing and spend above the budget are owner decisions (`wk decide D --kind merge-default-branch|deploy|spend ...`).

## 8. Reconcile and continue

After the last task, `wk reconcile`. If an acceptance check fails, the outcome is not met however many tasks are
verified: `wk next` says `gap` and lists them. Report done only after `wk next` says `done`, quoting the
reconciliation. Unfinished goals stay in `.work/` and the next session (any tool) continues from `wk next`.

## Budget, scope and decisions

- `budget`: `max_attempts` (default 2), `max_cost_usd` (`wk cost --usd`; `wk run` records Claude's own cost reports),
  `max_iterations` for `wk run`.
- `scope.allow`: path globs; `wk verify` fails a task that changed files outside them (`.work/` is always allowed).
  `scope.protect`: globs no task may change, such as the scripts the checks run.
- `authority.owner_only`: decision kinds only the owner answers; `authority.delegates`: who may answer for the owner;
  `authority.agent_may`: standing permissions (for example `approve-requirements`). Record every non-trivial choice with
  `wk decide` so the next session sees it.

The state file's fields are in `references/state.md`.
