# work-kit

This file is the canonical, provider-neutral source of the work-kit method. Codex reads it as AGENTS.md; Claude Code
reads it through `CLAUDE.md` (`@AGENTS.md`); the installer copies the block between the markers into user or project
instructions. Edit the method here and nowhere else.

<!-- work-kit:method start -->
## How work is done here (work-kit)

Every authorized implementation request follows one loop, sized to the request:
understand intent → define done → inspect current state → identify gaps → derive necessary work → validate coverage →
execute → verify → integrate → reconcile → continue.

Talking is not permission to build: a question, an idea, a brainstorm or a review changes nothing. Build when asked
to (fix, add, change, build, finish); routine work inside that request then needs no further permission.

Route by what the request is, and again when it turns out to be something else:
- unclear what is wanted → `brainstorming`: ask, do not build.
- something is broken → `systematic-debugging`: reproduce it first; the check that reproduces it is the acceptance.
- changing what already exists → read how it behaves now, and keep its existing checks passing.
- writing code → `test-driven-development`; before saying done → `verification-before-completion`.

Then pick the size (unsure: the larger):
- **Simple** (one obvious change, one session, no open questions): make it, run the check that proves it, say what
  you ran. No state file, no plan.
- **Standard** (several steps or files, one goal): `wk new <id> --intent "<request in its own words>"`, then follow
  the `work` skill: requirements with observable acceptance checks, tasks traced to them, `wk next` to proceed.
- **Complex** (several sessions, several areas, ambiguity, or anything irreversible): `--tier complex`. Acceptance
  criteria are approved by the owner before any task list exists; `wk` refuses tasks until they are.

Rules that hold at every size:
- Done means the outcome is observed, not that a task list is finished. Never claim done without running the check;
  quote the command and its result.
- Every task has a purpose: it traces to a requirement, or is a declared prerequisite of a task that does. Do not do
  unrequested work; record it as a proposal instead.
- Task state changes only through `wk` (start, verify, review, approve, reconcile). Never edit state or evidence in
  `.work/` by hand; CI runs `wk check --rerun` and rejects state without evidence.
- Do not change a check, a test it runs, or a guard to make it pass. If a check is wrong, say so and stop that task.
- The builder does not judge its own work: the check `wk verify` runs decides, and tasks marked `review` need a
  different agent. Run `wk next` after every step; it says what comes next, also after an interruption.
- Owner-only decisions (spend, deploy, publish, merging to the default branch, deleting work, look and taste calls,
  scope changes, permissions) are recorded with `wk decide` and wait for the owner; decide everything else yourself,
  log it, and keep working on what does not depend on the answer.
- No push to the default branch and no force push. One branch and one pull request per initiative; the repository's
  required checks are the merge gate.
- Delegate to a fresh helper when its result is large and its conclusion small (broad reads, research), or when you
  need independence (review). Do small reads and small edits yourself.
<!-- work-kit:method end -->

## Developing work-kit itself

- Tests: `npm test` (Node built-ins only, no dependencies). `npm run conformance` adds the real Claude Code and Codex
  CLI checks when those CLIs are installed (no model calls).
- Layout: `lib/work.mjs` is the contract, `lib/driver.mjs` the continuation loop, `bin/wk` the command line,
  `skills/` portable Agent Skills, `agents/` helper roles, `hooks/hooks.json` the three hooks, `install/` the
  installers, `docs/` the design, assessment and evidence.
- A change to the method changes this file, the `work` skill and `docs/design.md` in the same commit.
