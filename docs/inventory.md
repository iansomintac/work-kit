# work-kit component inventory

What was counted: every tracked file of work-kit at two commits, v0.1 = `d21177c` (main, 148 files) and v0.2 = `c2936e8` (branch `claude/work-kit-universal-standard-2hbm7w`, working tree, 79 files). The v0.1 rows come from a read-only inventory of `d21177c` that also ran all 41 payload cases (all passed, every exit code 0). Line counts are `wc -l`. v0.2 line counts were measured on the working tree.

## v0.1 components and what happened to each

| Component | Kind | Lines | What it did | Enforced or advisory | Fate in v0.2 |
|---|---|---|---|---|---|
| skills/brainstorming/SKILL.md | skill | 294 | idea-to-spec dialogue, ends with a spec | advisory | kept (skills/); brainstorming now hands off to `work` |
| brainstorming support (visual-companion.md, builder-check-prompt.md, 5 scripts) | skill support, 7 files | 1754 | local browser "visual companion" server for mockups | advisory | kept (skills/); brainstorming now hands off to `work` |
| skills/test-driven-development (SKILL.md + writing-good-tests.md) | skill | 330 + 198 | red-green-refactor discipline | advisory; skill-check hook demanded it before code edits | kept (skills/); brainstorming now hands off to `work` |
| skills/systematic-debugging/SKILL.md | skill | 283 | root-cause-first debugging | advisory | kept (skills/); brainstorming now hands off to `work` |
| systematic-debugging support (10 files) | skill support | 964 | technique notes, find-polluter.sh, 4 pressure-test scenarios | advisory | kept (skills/); brainstorming now hands off to `work` |
| skills/verification-before-completion/SKILL.md | skill | 120 | evidence before "done" claims | advisory; skill-check required it before PR creation | kept (skills/); brainstorming now hands off to `work` |
| skills/writing-plans/SKILL.md | skill | 204 | write a task plan to docs/superpowers/plans | advisory | replaced by the `work` skill and `wk` |
| skills/subagent-driven-development/SKILL.md | skill | 336 | run a plan task by task with fresh subagents | advisory | replaced by the `work` skill and `wk` |
| subagent-driven-development support (3 prompts, 7 references, 3 scripts) | skill support, 13 files | 857 | prompt templates, notes, shell helpers that build review packages | advisory | replaced by the `work` skill and `wk` |
| skills/talk-and-run/SKILL.md + RUN-LOOP.md | skill | 114 + 68 | the talk, then the run: plan, workers, checker, retry, park, merge | advisory (run-log enforced row validity only) | replaced by the `work` skill and `wk` |
| skills/build-a-unit (SKILL.md + templates/unit.md) | skill | 76 + 10 | one unit: spec with bound checks, build, capture, critic | advisory | replaced by the `work` skill and `wk` |
| skills/request-brief/SKILL.md | skill | 39 | request into a five-line brief | advisory | replaced by the `work` skill and `wk` |
| skills/write-spec/SKILL.md | skill | 250 | PRD/spec writing (Apache-2.0) | advisory | replaced by the `work` skill and `wk` |
| skills/roadmap-update/SKILL.md | skill | 266 | roadmap update and reprioritisation (Apache-2.0) | advisory | removed: product management, not the development method; still available from their Apache-2.0 source |
| skills/sprint-planning/SKILL.md | skill | 94 | sprint scoping (Apache-2.0) | advisory | removed: product management, not the development method; still available from their Apache-2.0 source |
| skills/brain/SKILL.md | skill | 48 | when and how to read and write the note-keeping brain | advisory | moved to extras/brain (opt-in, not part of the method) |
| bin/brain.mjs | CLI | 25 | brain entry, wires roots and ~/.claude paths | n/a | moved to extras/brain (opt-in, not part of the method) |
| lib/brain/* (23 modules incl. cli.mjs) | lib | 2053 | page model, schema, query, lint, gate, context, triage, facts, worktree removal | schema checks, objective cap, work-repo wall | moved to extras/brain (opt-in, not part of the method) |
| lib/ledger.mjs, record.mjs, card_count.mjs, brainbank.mjs | lib, 4 files | 431 | ledger records, eval bank, card counter | validation | moved to extras/brain (opt-in, not part of the method) |
| agents/implementer.md | agent | 28 | builds one task, reports about 10 lines | tool list | rewritten (agents/implementer.md) |
| agents/checker.md | agent | 30 | fresh checker runs the done check | read-only by tool list | replaced: `wk verify` runs the check itself; anti-cheat review moved to reviewer |
| agents/final-reviewer.md | agent | 26 | whole-branch review, `Head:` and `Verdict:` lines | advisory | merged into agents/reviewer.md |
| agents/plan-writer.md | agent | 27 | writes a plan in RUN-LOOP format | advisory | removed: planning is in the `work` skill and the driver's planner role |
| agents/research.md | agent | 24 | lookup seat on a cheap model | advisory | kept |
| scripts/hard-rules.mjs + push-rules.mjs | hook + helper | 21 + 284 | denies push to main/master and force push (Bash and GitHub MCP) | DENIES | kept as `wk hook pre-tool` |
| scripts/compact-state.mjs | hook (PreCompact, SessionStart compact) | 65 | writes .kit/progress.md, re-injects it on compact | advisory | replaced by `wk hook session-start` (fires on startup, resume and compact) |
| scripts/session-stop.mjs | hook (Stop) | 18 | past 400k tokens, blocks stop once and asks for .kit/resume.md | BLOCKS once | replaced: committed state plus `wk hook stop` continuation |
| scripts/kit-exclude.mjs | hook (SessionStart) | 22 | appends `.kit/` to .git/info/exclude | none | removed: state is committed; .work/.gitignore covers .local/ |
| scripts/delegate-nudge.mjs | hook (PostToolUse) | 87 | one reminder to delegate at 150k context | advisory | removed: advisory nudges; the rules they nudged are in the AGENTS.md method |
| scripts/subagent-short.mjs | hook (SubagentStop) | 33 | blocks a helper reply that is long or log-like | BLOCKS once | removed: advisory nudges; the rules they nudged are in the AGENTS.md method |
| scripts/sourced-stop.mjs + sourced-core.mjs | hook + helper | 23 + 37 | blocks a final message with an unsourced recommendation | BLOCKS once | removed: advisory nudges; the rules they nudged are in the AGENTS.md method |
| scripts/commit-health.mjs | hook (PostToolUse Bash) | 142 | after a failed signed commit, tells the agent to check once | advisory | removed: advisory nudges; the rules they nudged are in the AGENTS.md method |
| scripts/skill-check.mjs | hook (PreToolUse edits, PR creation) | 92 | refuses code edits unless the TDD skill was loaded | DENIES | removed: advisory nudges; the rules they nudged are in the AGENTS.md method |
| scripts/edit-tests.mjs | hook (PostToolUse Edit/Write) | 37 | ran the project's related tests after every edit | advisory (needs npm script `test:related`) | removed: ran the project's related tests after every edit; verification is `wk verify` |
| scripts/worker-cap.mjs | hook (PreToolUse Agent) | 130 | denies an implementer without a worktree, or a 4th live worker | DENIES | removed: the driver runs one agent at a time; concurrency is an owner policy |
| scripts/agent-model-gate.mjs | hook (PreToolUse Agent) | 34 | nudged to set a model per helper | advisory | removed: models are set in agent definitions (it only nudged in the kit) |
| scripts/hook-core.mjs, lib.mjs | helpers | 63 + 169 | project root, token helpers; child-process output capture | n/a | removed with their callers |
| bin/run-log.mjs | CLI | 152 | run progress log: init, row, strike, park at 2 strikes | row validity enforced | replaced: evidence, costs and log live in .work/<id>.json, written by `wk` |
| setup/setup.mjs | setup | 80 | merges env defaults into ~/.claude/settings.json, keeps a marked block in ~/.claude/CLAUDE.md | refuses invalid JSON or broken markers | replaced by install/install.mjs and the AGENTS.md method block; the two env defaults are no longer set |
| setup/CLAUDE.md, state.md, settings-defaults.json | setup data | 33 + 4 + 1 | working-agreement block, state-location fragment, two env defaults | advisory | replaced by install/install.mjs and the AGENTS.md method block; the two env defaults are no longer set |
| payloads/*.json (41) | test cases | 504 | stdin, env, files and expectation per hook case | n/a | replaced by test/*.test.mjs |
| .claude-plugin/marketplace.json, plugin/.claude-plugin/plugin.json, plugin/hooks/hooks.json | manifests | 1 + 1 + 125 | marketplace listing, plugin manifest, 14 hook entries on 7 events | n/a | replaced by root .claude-plugin/ manifests and hooks/hooks.json (one plugin root for Claude Code and Codex) |
| README.md, plugin/THIRD_PARTY.md, 2 licence files | docs | 38 + 10 + licences | install notes, attribution (MIT and Apache-2.0) | n/a | rewritten; only the superpowers MIT licence remains |

## Open PR #2

Adds 13 files: `progress-guard.mjs` (29 lines, PreToolUse hook that denies a file-tool write to `.kit/runs/<run>/progress.md`, Bash not parsed), `task-boundary.mjs` (32 lines, advisory nudge after every `git commit` to hand off at the task boundary), their registration in hooks.json (12 to 14 scripts per its README), 8 payloads (all pass), and README and setup/CLAUDE.md text saying work repositories do not feed the brain (`BRAIN_HOME_OWNER`). Superseded: the progress file it guards no longer exists; task boundaries come from `wk next`; the brain guard rule goes with extras/brain.

## v0.2 components

| Component | Kind | Lines | Role |
|---|---|---|---|
| bin/wk | CLI | 195 | the one command: new, status, next, validate, packet, start, verify, review, approve, decide, cost, reconcile, check, run, abandon, hook |
| lib/work.mjs | lib | 520 | core contract: schema work-kit/work@1, state transitions, evidence rules, `next` |
| lib/driver.mjs | lib | 71 | continuation loop, one fresh agent per step; used by `wk run` and by the Yunagi Hours service |
| lib/push-rules.mjs | lib | 284 | shell tokenizer and push/force-push judgement used by `wk hook pre-tool` |
| contracts/work.d.ts | types | 37 | TypeScript types for consumers of the contract |
| schemas/work.schema.json | schema | 53 | JSON Schema for .work/<id>.json |
| hooks/hooks.json | hook registry | 13 | 3 entries: SessionStart, Stop, PreToolUse (Bash), all `wk hook <name>` |
| .claude-plugin/plugin.json | manifest | 9 | plugin manifest, shared root for Claude Code and Codex |
| .claude-plugin/marketplace.json | manifest | 1 | marketplace listing |
| install/install.mjs | installer | 159 | installs plugin and the method block (Claude Code user scope, Codex, project) |
| AGENTS.md | method | 48 | the method block: the rules the removed hooks used to nudge |
| CLAUDE.md | pointer | 1 | points Claude Code at AGENTS.md |
| README.md | doc | 38 | install, commands, state |
| THIRD_PARTY.md | doc | 12 | attribution for borrowed skills |
| licenses/ (1 file) | licence | 21 | superpowers MIT licence |
| package.json | manifest | 15 | version 0.2.0, bin `wk`, test scripts |
| .github/workflows/test.yml | CI | 12 | runs the tests |
| agents/implementer.md | agent | 19 | builds one task from the packet |
| agents/reviewer.md | agent | 22 | independent review incl. anti-cheat check; replaces checker and final-reviewer |
| agents/research.md | agent | 24 | lookup seat |
| skills/work/SKILL.md | skill | 106 | the method: intent to verified outcome through `wk` |
| skills/work/references/state.md | skill support | 22 | .work/<id>.json layout |
| skills/brainstorming/SKILL.md | skill | 295 | idea-to-spec dialogue, hands off to `work` |
| skills/brainstorming/builder-check-prompt.md | skill support | 23 | builder check prompt |
| skills/brainstorming/visual-companion.md | skill support | 299 | visual companion guide |
| skills/brainstorming/scripts/{server.cjs, helper.js, frame-template.html, start-server.sh, stop-server.sh} | skill support, 5 files | 723 + 167 + 213 + 209 + 120 | visual companion server and frame |
| skills/test-driven-development/SKILL.md | skill | 330 | red-green-refactor |
| skills/test-driven-development/writing-good-tests.md | skill support | 198 | test-writing notes |
| skills/verification-before-completion/SKILL.md | skill | 120 | evidence before done claims |
| skills/systematic-debugging/SKILL.md | skill | 283 | root-cause-first debugging |
| skills/systematic-debugging/ support (CREATION-LOG, condition-based-waiting.md and -example.ts, defense-in-depth, find-polluter.sh, root-cause-tracing, test-academic, test-pressure-1..3) | skill support, 10 files | 119 + 115 + 158 + 122 + 72 + 169 + 14 + 58 + 68 + 69 | debugging technique notes and pressure scenarios |
| extras/brain (29 files) | opt-in extra | 2557 (SKILL.md 48, bin/brain.mjs 25, 27 lib files 2484) | the brain skill, CLI and lib, moved unchanged in role |
| test/work.test.mjs | test | 216 | unit tests for the contract and enforcement rules |
| test/conformance.test.mjs | test | 127 | same initiative reaches the same end state through process and in-process drivers |
| test/platforms.test.mjs | test | 74 | install and discovery on real Claude Code and Codex CLIs, skipped if absent |
| test/helpers.mjs | test helper | 68 | throwaway repos and sample initiative |
| test/fixtures/agent.mjs | test fixture | 42 | fake agent command |
| tools/mutation.mjs | tool | 35 | breaks each enforcement rule in turn and counts the tests that catch it |

## Counts

| Measure | v0.1 (d21177c) | v0.2 (c2936e8) |
|---|---|---|
| Skills (dirs with SKILL.md) | 13 | 5 (+1 in extras/brain) |
| Agents | 5 | 3 |
| Hook scripts (registered) | 12 (+4 helper modules) | 0 (hooks run inside `wk`) |
| Hook entries in hooks.json | 14 | 3 |
| Hook events | 7 | 3 |
| bin CLIs | 2 (run-log, brain) | 1 (`wk`) (+1 in extras/brain) |
| Lib modules, excluding brain | 4 (+4 hook helpers in scripts/) | 2 (work, driver) + push-rules |
| State stores | 4 (.kit/, brain dir, ledger dir, ~/.claude settings and CLAUDE.md) | 1 (.work/, committed) |
| Total files | 148 | 79 |
| Plugin code lines (.mjs .cjs .js .sh .ts .html, bin scripts; excluding docs, payloads, tests) | 5843 | 5472 |
| Same, also excluding brain and extras | 3334 | 2963 |

Since that count (same day, the outcome-kit merge): `test/hardening.test.mjs` and `test/live.mjs` added; `lib/work.mjs`,
`lib/driver.mjs`, `bin/wk` and `tools/mutation.mjs` grew (line counts in `evidence/2026-12-07-acceptance.md`).

Commands: files `git ls-tree -r --name-only d21177c | wc -l` and `git ls-files | wc -l`; lines `wc -l` summed over the matching extensions listed above at each commit; hook entries counted by parsing hooks.json; skills by `SKILL.md` files.
Note: the earlier inventory text said 12 command entries in v0.1 hooks.json; parsing the file gives 14 entries on 7 events (12 scripts, two registered twice).
