# Yunagi Hours integration interface

Yunagi Hours should consume work-kit's method, contract and loop rather than keep its own. This is the interface and
the order to adopt it in; nothing here changes the live service.

## Today (read on Yunagi master c1820b05, 2026-12-07)

- The service starts Claude through the Agent SDK with `settingSources: []` (`service/adapters/claude.ts:75`), so no
  CLAUDE.md, plugin or skill loads; instructions go in through `systemPrompt.append` (`claude.ts:160`). Codex runs as
  `codex app-server` with `developerInstructions` (`service/adapters/codex.ts:38-41, 162`) and a config override that
  strips plugins (`codex-config.ts`).
- Work is modelled twice: the service's `TownTask`/`TeamStep` (`shared/contracts.ts:316-404`, with `doneWhen`,
  `dependsOn`, `verdict`) and the PM tools' `plan.json`, `done-checks.json`, run-log tables and verdict files
  (`tools/pm/`). Neither has requirement ids, coverage checks or reconciliation.
- work-kit is built one way from Yunagi files (`tools/kit/manifest.json`); Yunagi does not use it.

## Interface

| Yunagi needs | work-kit provides |
|---|---|
| The method text for its sessions | `methodBlock()` from `install/install.mjs` (the AGENTS.md block), appended to `systemPrompt.append` / `developerInstructions` |
| Skills for its sessions | Claude SDK: the `plugins` option with a local path to the work-kit checkout (per the Agent SDK docs; not yet tried in the service); Codex app-server: the work-kit plugin in the clean-room `CODEX_HOME` |
| A unit of work, its plan and status | `.work/<id>.json` read through `loadWork`, `next`, `summary` (`lib/work.mjs`); types in `contracts/work.d.ts` |
| Running a plan | `drive({ root, id, runAgent, log, parallel?, dispatch?, exec? })` (`lib/driver.mjs`) with `runAgent(role, prompt, env, { cwd })` implemented by the service's existing session adapters (one fresh session per call in `cwd`, `env` → session metadata; resolve to `{cost_usd}` to have spend recorded). Returns 0 done, 2 owner, 3 stopped, 4 another driver already runs it. |
| Watching before trusting | `drive({ ..., dispatch: false })` / `wk run --shadow`: reports the next action and the unmet acceptance checks, starts nothing, writes nothing |
| Changing state from the service | `update(root, id, fn)` (`lib/work.mjs`): a locked read-modify-write, so the service, a `wk` command and a running loop never overwrite each other |
| Owner questions in the town | `next().action === 'ask-owner' \| 'approve-requirements'` → the town's existing question relay; the answer calls `decide()` / `approve()` with the owner's name |
| Showing progress | `summary(work)` and the `log` / `evidence` arrays (each with commit, exit code, time) |
| The merge gate | CI step `wk check --rerun` as a required check, beside `test` and `mio-e2e` |

The in-process path is exercised by `test/conformance.test.mjs` ("in-process driver (Yunagi Hours path)"): the same
initiative reaches the same verified, reconciled end state as the command-line and in-session paths.

## Mapping

| Yunagi today | work-kit |
|---|---|
| `TeamStep { id, title, files, doneWhen, dependsOn, status, verdict }` | `Task { id, title, files, verify, depends, state, reviews }` + `traces` |
| checker verdict file `docs/pm/verdicts/<sha>.checker.json` | `evidence[]` written by `verify()` (commit, exit, output hash) |
| reviewer verdict + merge gate | `review: true` task or whole-branch reviewer; CI `wk check --rerun` |
| `done-checks.json` goal checks | requirement `accept` checks; `reconcile()` |
| run-log rows, `REVIEW_CAP`, two strikes | `log`, `costs`; `budget.max_attempts` |
| lead resume files, hourly check-in, session-stop hand-off | committed state + `next()`; the check-in calls `drive()` or `wk next` |

## Adoption order (each step reversible, each its own PR, all Ian's to merge)

1. Vendor work-kit at a pinned commit (a git submodule or a copy updated by a script; no npm package, so no new
   dependency) and add `wk check --rerun` to CI. Nothing else changes; existing initiatives have no `.work/` file.
   Put the goal itself in as a draft initiative and run it in shadow mode beside the current workflow (below).
2. New PM work items become `.work/` initiatives; `plan.json` keeps its roadmap role and links initiative ids.
3. The service's task runner calls `drive()` with its adapters; `TeamStep` is derived from `Task` for the town view.
4. Retire what the contract replaces: run-log, verdict files, done-checks, the resume/hand-off hooks (listed in
   `migration.md`).
5. Reverse `tools/kit`: Yunagi stops building work-kit; improvements are made in work-kit and pulled in.

The client (`src/`) and `shared/contracts.ts` change only at step 3, and only by adding a mapping; the
coordinator-resident contracts of 2026-09-19 are not touched.
