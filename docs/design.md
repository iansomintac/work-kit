# work-kit 0.2: design and contracts

Status: built and tested on branch `claude/work-kit-universal-standard-2hbm7w`, 2026-12-07; not merged. Why each choice
was made is in `assessment.md`; what changed per component is in `inventory.md`.

## Goal

One method takes an authorized request to a verified outcome in Claude Code, in Codex and in Yunagi Hours, with
the same rules enforced the same way, and without a long-running chat being what keeps the work alive.

## Shape

```
AGENTS.md                 canonical method (block between markers) + notes for developing work-kit
CLAUDE.md                 "@AGENTS.md" (Claude Code reads AGENTS.md itself only when no CLAUDE.md exists)
.claude-plugin/           marketplace.json + plugin.json: one plugin root, read by Claude Code and by Codex
skills/                   Agent Skills (name + description frontmatter): work, test-driven-development,
                          systematic-debugging, verification-before-completion, brainstorming
agents/                   implementer, reviewer, research (Claude Code format; the installer generates Codex TOML)
hooks/hooks.json          SessionStart, Stop, PreToolUse(Bash) -> bin/wk hook ...  (same JSON shape in Codex)
bin/wk                    command line (on PATH in Claude Code while the plugin is enabled)
lib/work.mjs              the contract: state, rules, transitions, integrity
lib/driver.mjs            the continuation loop shared by `wk run` and the Yunagi service
lib/push-rules.mjs        push safety parser (from v0.1)
schemas/, contracts/      JSON Schema and TypeScript types of the state file and the driver API
install/install.mjs       Claude Code, Codex and project installers
test/                     contract, conformance and platform tests; tools/mutation.mjs proves they can fail
extras/brain/             the v0.1 brain, opt-in, outside the method
```

Node built-ins only; no dependencies; Node 20 or newer.

## Provider-specific configuration, and only where necessary

| Concern | Shared | Claude Code only | Codex only |
|---|---|---|---|
| Method text | AGENTS.md block | `@AGENTS.md` import in CLAUDE.md (user block in `~/.claude/CLAUDE.md`) | `~/.codex/AGENTS.md` block (Codex has no import) |
| Skills | `skills/*/SKILL.md`, one plugin root | plugin install | plugin install (Codex reads `.claude-plugin/marketplace.json`) |
| Helper roles | `agents/*.md` | plugin agents | generated `~/.codex/agents/*.toml` |
| Hooks | `wk hook <event>`, same input/output JSON | plugin `hooks/hooks.json` | `~/.codex/hooks.json` (Codex runs plugin hooks only in its desktop app; CLI hooks need the user's trust) |
| Headless agent | `wk run` / `drive()` | preset `claude -p --permission-mode acceptEdits` | preset `codex exec --full-auto -` |
| CI gate | `wk check --rerun` | - | - |

## Execution contract

State: `.work/<id>.json` (schema `work-kit/work@1`; `schemas/work.schema.json`, `contracts/work.d.ts`), committed on
the work branch. Simple changes create none.

Definition (written by people and agents): `asks` (the request split into parts), `requirements` (id, must, text,
`accept` checks, `gap`), `tasks` (id, title, `traces` or `prereq_for` + `why`, `depends`, `verify`, optional `files`,
`review`, `needs`), `budget`, `scope`, `authority`, `auto`.

State (written only by `lib/work.mjs`): task `state`, `attempts`, `builder`, `evidence`, `reviews`, `last_failure`;
`approval`, `decisions`, `human_checks`, `costs`, `reconciliations`, `log`, `status`.

Rules, all in `validate()`:
1. Every ask is covered by a requirement or excluded with a reason (missing requirements).
2. Every must requirement has at least one acceptance check, and is either covered by a task or marked already met.
3. Every task traces to a requirement, or is a declared prerequisite (with a why) of a task that does, and that task
   depends on it (unjustified work).
4. Every task has a check; references resolve; dependencies have no cycle.
5. Complex work: tasks may exist only while the requirements' approval hash matches the current asks and requirements.

Transitions:

```
todo --start--> doing --verify ok--> verified            (review: true  -> review --review by another actor--> verified)
                  |                                      (human check   -> awaiting --approve by owner--> verified)
                  +--verify fail--> failed --start--> doing ...   attempts = budget.max_attempts -> parked
```

`start` refuses: plan problems, unverified dependencies, unanswered decisions the task needs, unapproved complex work.
`next()` is a pure function of the file and returns one of: `fix-plan`, `approve-requirements`, `resume` (a task left
`doing`: recovery first), `review`, `start`, `decide` (a decision a task needs that the agent may make), `ask-owner`, `stop` (parked with blocked dependants, budget, stuck),
`reconcile`, `gap`, `done`.

## Verification contract

1. Evidence comes from running the check, here: `verify()` records commit, exit code, output hash, the last lines and
   the exact command. Nothing an agent writes changes a task to verified.
2. Checks are pinned when work starts (`pins` per acceptance id, `pin` per task). A changed or removed pinned check
   blocks `reconcile` and fails `integrity` until the owner re-pins (`wk approve checks`); new checks may be added.
3. A check passes when it exits 0 and, if `expect` is set, its output matches. A change outside `scope.allow` fails
   the task even if the check passes.
4. Independence: tasks marked `review` need a reviewer whose name differs from the builder's; the driver gives each
   agent a distinct actor name. Human acceptance needs the owner or a named delegate.
5. Completion: `reconcile()` re-runs every must acceptance check. The initiative is `done` only if all pass and every
   task is verified or parked; otherwise `next()` says `gap` (outcome not met although tasks are) or `stop`.
6. Integrity (CI): `integrity()` / `wk check --rerun` fails when a task is verified without passing evidence from its
   current check, a pinned check changed, a review or owner approval is missing, a done initiative lacks a passing reconciliation or its
   approval no longer matches, or any verified check or acceptance fails now. Making it a required status check is the
   protected completion transition; hooks are not relied on for it.

## Continuation

Three ways, one state file, no memory outside it:
- In a session: SessionStart prints `wk status`; the Stop hook blocks a stop while `next()` has agent work, once per
  state change (no progress, no block), never for owner actions, never inside `wk run`'s own agents (`WK_ROLE`), and
  not at all with `"auto": false` or `WK_AUTOCONTINUE=0`.
- Unattended: `wk run --agent claude|codex|"<cmd>"` (or `drive()`): one fresh agent per step, prompt on stdin; the loop
  runs the check itself after every builder; stops with exit 0 (done), 2 (owner) or 3 (parked, budget, stuck).
  Killed at any point, it continues from the file when started again (tested).
- From anywhere else: a scheduled job, a new session in either tool, or the Yunagi service calls `wk next` / `drive()`.

## Decisions and budget

`authority.owner_only` (default: spend, deploy, publish, merge-default-branch, delete, look, scope, permissions)
names decision kinds only the owner or `authority.delegates` may answer; `authority.agent_may` grants standing
permissions such as `approve-requirements`. An unanswered decision blocks only the tasks that `needs` it; `next()`
returns `ask-owner` once nothing else can run. `budget.max_attempts`, `max_cost_usd` (from `wk cost`) and
`max_iterations` stop the loop; `scope.allow` limits files.

## Known limits

- Pins live in the same file an agent can edit: deliberately rewriting a pin together with its check is caught only by
  review of the `.work/` diff. Make that review the owner's with GitHub CODEOWNERS on `.work/` (`migration.md`).
- Builders run by `wk run` are refused `verify`, `review`, `approve`, `reconcile`, `reopen` and `start` (`WK_ROLE`).
- Actor names are declared, not authenticated: a single agent could run `wk review` under another name. The driver
  assigns names, and CI re-running every check is what an agent cannot fake.
- `wk check --rerun` runs the repository's checks in CI; checks that need secrets or a display must be written to run
  there or marked `human`.
- Cost is recorded when a tool reports it (`wk cost`); `wk run` does not parse the CLIs' cost output yet.
- Codex CLI hooks run only after the user trusts them; until then Codex continuation is `wk run` or a new session.
- No LICENSE file for work-kit's own code yet: choosing one is the owner's call (the plugin directory requires one;
  Claude Code and Codex do not).
