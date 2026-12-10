# work-kit 0.2: design and contracts

Status: built and tested on branch `claude/work-kit-universal-standard-2hbm7w`, 2026-12-07; merged to `main` on the owner's decision D1, 2026-12-08 (the `v0.2.0` tag is the owner's to make: the session that built this could not push a tag); accepted by the owner with four limits written down, 2026-12-09 (`docs/evidence/2026-12-07-acceptance.md`, last section). Why each choice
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
| Headless agent | `wk run` / `drive()` | preset `claude -p --permission-mode acceptEdits --output-format json` (+ `--max-budget-usd` when a budget is set, `--add-dir <folder of the result file>` for a planner or reviewer) | preset `codex exec --sandbox workspace-write -` |
| CI gate | `wk check --rerun` | - | - |

## Execution contract

State: `.work/<id>.json` (schema `work-kit/work@1`; `schemas/work.schema.json`, `contracts/work.d.ts`), committed on
the work branch. Simple changes create none.

Definition (written by people and agents): `asks` (the request split into parts), `requirements` (id, must, text,
`accept` checks, `gap`), `tasks` (id, title, `traces` or `prereq_for` + `why`, `depends`, `verify`, optional `files`,
`review`, `needs`), `budget`, `scope`, `authority`, `auto`.

State (written only by `lib/work.mjs`): task `state`, `attempts`, `builder`, `evidence`, `reviews`, `last_failure`,
`run` (a builder in flight), `interrupted`;
`unneeded`; `approval`, `plan_review`, `planner`, `decisions`, `human_checks`, `costs`, `reconciliations`, `log`,
`status`.

Rules, all in `validate()`:
1. Every ask is covered by a requirement or excluded with a reason (missing requirements).
2. Every must requirement has at least one acceptance check, and is either covered by a task or marked already met.
3. Every task traces to a requirement, or is a declared prerequisite (with a why) of a task that does, and that task
   depends on it (unjustified work).
4. Every task has a check; references resolve; dependencies have no cycle.
5. Complex work: tasks may exist only while the requirements' approval hash matches the current asks and requirements.
6. Complex work: every task that serves a requirement says in one sentence why the requirement needs it (`why`). A
   reference alone does not show a task contributes; the sentence is what the plan reviewer and the owner read.
7. Two tasks that serve the same requirements with the same check are one task written twice (duplicate).
8. A task whose requirement already passes every acceptance check before the task is built, and whose own check is
   not one of them, is not needed as written: it goes back to the plan (`unneeded`, its pin dropped) instead of to a
   builder. Sent again unchanged it is still not needed; changed and found not needed a second time it is parked
   for the owner, because the definition of done cannot see what it adds and more planning will not change that.
9. Complex work: no task starts until a reader who did not write the plan has reviewed the tasks as they are now
   written (`plan_review`, keyed by a hash of each task's definition and of the requirements it was read against;
   `wk review-plan`). A changed or added task, or changed requirements, need a new review; a rejected plan goes back
   to the planner with the findings, at most twice in one run. After three plans refused in a row (`plan_review.refused`,
   kept in the state file, so it counts across runs) the next action is `ask-owner`: the owner accepts the plan as
   written (`wk review-plan --pass`), sends it back once more (`--again`) or says what to change (`--fail --note`).
   A pass, or any review by the owner, starts the count again.

Rules 6 to 9 use the one state file; there is no second planning store. What they cannot do is judge meaning: a
plausible reason for a pointless task passes rule 6, which is why rule 9 puts a second reader on it and rule 8
tests the claim against the checks.

Transitions:

```
todo --start--> doing --verify ok--> verified            (review: true  -> review --review by another actor--> verified)
                  |                                      (human check   -> awaiting --approve by owner--> verified)
                  +--verify fail--> failed --start--> doing ...   attempts = budget.max_attempts -> parked
```

`start` refuses: plan problems, unverified dependencies, unanswered decisions the task needs, unapproved complex work,
complex work whose plan no independent reader has seen.
`next()` is a pure function of the file and returns one of: `fix-plan`, `approve-requirements`, `review-plan`, `resume` (a task left
`doing`: recovery first), `review`, `start`, `decide` (a decision a task needs that the agent may make), `ask-owner`, `stop` (parked with blocked dependants, budget, stuck),
`reconcile`, `gap`, `done`. A pinned check changed after work started is `ask-owner`, never a reconcile.

## Verification contract

1. Evidence comes from running the check, here: `verify()` records commit, exit code, output hash, the last lines and
   the exact command. Nothing an agent writes changes a task to verified.
2. Checks are pinned when work starts (`pins` per acceptance id, `pin` per task). A changed or removed pinned check
   blocks `reconcile` and fails `integrity` until the owner re-pins (`wk approve checks`); new checks may be added.
3. A check passes when it exits 0 and, if `expect` is set, its output matches. A change outside `scope.allow` fails
   the task even if the check passes.
4. Independence: tasks marked `review` need a reviewer whose name differs from the builder's; the driver gives each
   agent a distinct actor name. Human acceptance needs the owner or a named delegate.
5. Completion: `reconcile()` re-runs every must acceptance check. The initiative is `done` only if all pass, no file
   outside `scope.allow` or matching `scope.protect` changed since the base commit, and every task is verified or parked; otherwise `next()` says `gap` (outcome not met although tasks are) or `stop`.
6. Integrity (CI): `integrity()` / `wk check --rerun` fails when a task is verified without passing evidence from its
   current check, a pinned check changed, a review or owner approval is missing, a done initiative lacks a passing reconciliation or its
   approval no longer matches, or any verified check or acceptance fails now. Making it a required status check is the
   protected completion transition; hooks are not relied on for it.
7. Re-running a check proves little if what the check runs was edited. So `integrity()` also compares every
   `scope.protect` file (the tests behind the acceptance checks, the CI workflow) against the plan's base commit, in
   the clone CI made of the delivered revision; a difference fails, and so does a clone too shallow to compare (the
   CI template fetches full history). Evidence is therefore judged at the delivered commit, not at the commit an
   agent recorded.

What a worker can and cannot change to get a pass:

| Changed by the worker | Caught by |
|---|---|
| The check command, or an acceptance check | The pin: `reconcile` blocks and `wk check` fails until the owner re-pins |
| The tests or scripts a check runs | `scope.protect`: the task fails locally, and `wk check` fails on the fresh clone |
| The state file (evidence, approval, pins, `done`) | With a separate worker user: it cannot be written. Without one: nothing local; a consistent forgery passes `wk check`, and only the owner's review of the `.work/` diff sees it |
| The CI workflow file | `scope.protect` fails `wk check`, but an edited workflow can simply not run it. Only repository settings close this: the check required by branch protection, and "Require review from Code Owners" with `.github/` and `.work/` in CODEOWNERS (https://docs.github.com/en/repositories/managing-your-repositorys-settings-and-features/customizing-your-repository/about-code-owners) |
| work-kit's own code | Not in the worker's checkout: CI checks work-kit out from the repository and ref set in repository variables |

## Continuation

Three ways, one state file, no memory outside it:
- In a session: SessionStart prints `wk status`; the Stop hook blocks a stop while `next()` has agent work, once per
  state change (no progress, no block), never for owner actions, never inside `wk run`'s own agents (`WK_ROLE`), and
  not at all with `"auto": false` or `WK_AUTOCONTINUE=0`.
- Unattended: `wk run --agent claude|codex|"<cmd>"` (or `drive()`): one fresh agent per step, prompt on stdin; the loop
  runs the check itself after every builder; stops with exit 0 (done), 2 (owner), 3 (parked, budget, stuck) or 4
  (another driver holds this initiative). Killed at any point, it continues from the file when started again (tested).
  Agents in a run never write state. A planner, plan reviewer, reviewer or decider leaves its result as JSON in the
  file named by `WK_OUT`; the loop reads it (a regular file of its worker's, not a link or a pipe, at most 256 KB),
  takes only what that role may say (`propose()` takes well-formed definition entries and nothing else, merged by
  id, so what a planner does not send is kept; a verdict
  is a verdict), and records it. The file is under `/tmp`, not in the checkout: Codex's `workspace-write` sandbox
  counts `/tmp` as workspace and makes `.git` read-only (https://learn.chatgpt.com/docs/agent-approvals-security).
  The prompt ends with the file's path, and the Claude preset is given its folder (`--add-dir`): a headless Claude
  may neither run the shell command that would read `WK_OUT` nor write outside its folders (seen live, stage 2).
  A builder need not commit: neither tool's unattended mode lets it by default (Claude refuses `git commit`
  without an allow rule, Codex's sandbox makes `.git` read-only), so the loop commits what a builder left before
  it runs the check, and only that: a file that was loose before the builder started and is as it was (the
  owner's own, or something the task's check wrote) stays loose, and nothing under `.work/` is committed with
  it, staged or not; a removal the builder staged is committed too. A commit the loop cannot make is a failed
  attempt, as it is in a worktree (these four
  found in the two reviews before the merge).

Restartable is not automatic. `wk run` is restartable: any kill loses nothing. It becomes automatic when something
runs it again, and the simplest supported thing is a timer on one host, because a second `wk run` is harmless:

```
*/10 * * * * cd /path/to/checkout && wk run --id <id> --push >> .work/.local/run.log 2>&1
```

Each tick either finds a live driver (exit 4, nothing happens), finishes what a dead one left (first stopping any
agent that driver left running: each agent's process group is noted under `.work/.local/<id>.agents/`), or finds
nothing to do (done, or waiting on the owner: no agent is started). A systemd timer or a cloud routine starting from
a fresh clone does the same job. One host drives a branch: a host whose push is rejected because the remote is ahead
stops before starting anything and says to pull. That is a rule, not a distributed lock, and it is enough for one
owner; nothing more is built.
- From anywhere else: a scheduled job, a new session in either tool, or the Yunagi service calls `wk next` / `drive()`.

## Running unattended safely

These came from outcome-kit, the kit a parallel Yunagi Hours session built and reviewed for the same goal
(`claude/code-workflow-simplify-igie0y`), carried into this loop instead of kept as a second kit. All are in
`test/hardening.test.mjs`.

| Rule | How |
|---|---|
| One driver per initiative | `drive()` takes `.work/.local/<id>.run.lock` (a directory, created atomically, holding the pid); a second driver gets exit 4. A dead owner's lock is taken over. Per machine. |
| No lost updates | Every state change, from the loop or a `wk` command, is `update()`: lock, re-read, change, write. Checks run outside the lock (`runTaskCheck`, `runAcceptance`) and only their result is recorded inside it. |
| Crashes are counted | `dispatch()` records a builder or reviewer in the file before it is launched. A record still there at the next dispatch means the run was killed: `interrupted` goes up, and at `budget.max_attempts` the task is parked. Planners and deciders are recorded on the initiative the same way (`dispatchPlan()`); at the budget the run stops and says so. |
| Work that is not needed | Before a builder is started (and when `wk start` is used in a session), the task's check is run. Passing already, on committed work: recorded as already met, with no agent spent (a pass that rests on uncommitted work goes to a builder, who commits it). Failing: kept on the task as `red`, so the later pass is a fix that was seen failing first. |
| An agent that fails | An agent that ends in error or is killed, having changed nothing down to the content of files that were already changed (a usage or rate limit, a lost connection, out of memory), is not counted against the task. The run waits (`WK_RETRY_WAIT_MS`, default 10 s, doubling, at most 5 min) and tries again; after three in a row it stops and says why. Nothing is parked. |
| State that travels | After each step the loop commits `.work/<id>.json` (`--no-commit` turns this off). Ctrl-C still commits what was recorded. `--push` also pushes the branch with the driver's own credentials and hooks; never the default branch (the remote is asked which that is, and when it cannot say nothing is pushed), and never in separate-user mode, where the hooks and git settings are the worker's to write: a clone on another machine, or a cloud routine starting from a fresh clone, continues from there. |
| An agent that cannot start | When the agent is not installed or not runnable by the user it runs as, the run stops and says so; nothing is counted against the task. |
| Time limit | An agent gets `WK_AGENT_TIMEOUT_MS` (default one hour). At the limit its whole process group is killed and the step ends, whatever it left running. Ctrl-C on `wk run` does the same. |
| Clean environment | Agents and checks started by the loop get an allowlist: a base set (PATH, HOME, locale, proxy and certificate names), `WK_*`, the agent preset's names, and `--env-pass` / `WK_ENV_PASS` (`PREFIX_*` allowed). `GH_*`, `GITHUB_*`, `GIT_*` and names ending like a secret (`TOKEN`, `SECRET`, `PASSWORD`, `CREDENTIALS`, `API_KEY`, with or without `_FILE`) pass only when named exactly; each preset names its own key. `WK_ENV=inherit` turns it off. |
| Protected files | `scope.protect` globs (the checks' own scripts, a goal file): a task that changes one fails, whatever `scope.allow` says. |
| Parallel tasks | `--parallel <n>` (default 1). Above 1, ready tasks are built at once, each in its own git worktree on branch `wk/<id>/<task>`; the loop then checks, merges and records them one at a time. A branch that changes `.work/`, does not merge, or whose leftover work cannot be committed is a failed attempt; the retry builds on what landed. With uncommitted work in the checkout (worktrees would miss it), or when a worktree cannot be made (no commit yet), tasks are built one at a time instead and no attempt is counted. A branch of that name the loop did not create is renamed to `backup/...`, never deleted. |
| Watch only | `--shadow` (`dispatch: false`): prints the next action, what would be dispatched and which acceptance checks are unmet. Starts nothing and writes nothing. It does run the acceptance commands. |
| Cost | When the agent prints `total_cost_usd` (Claude Code's JSON output does), it is recorded and counts against `budget.max_cost_usd`; Claude is also given the remaining budget as `--max-budget-usd`. |
| Separate worker user | `--worker-uid <uid>` (the driver must be root, as in a cloud container): agents, checks and the loop's own git run as that user. The worker owns the checkout; the driver keeps `.work/`, and the top folder gets the sticky bit so `.work/` cannot be replaced. The worker cannot write state, read the driver's files or signal the driver (tested with a worker that tries, including one that runs `wk approve` under the owner's name, clears its role, or commits a forged state file: the loop's copy is the one that stands). Every step runs in this mode, because agents hand results to the loop instead of writing state: a whole complex initiative with a rejected plan, corrective planning, a failed review and its repair is in the tests. Afterwards the checkout belongs to the worker user; `chown -R` gives it back. |

After such a run the checkout is the worker's and `.work/` is root's. Root working there by hand (`wk check`,
`wk start`) runs git and the checks as the checkout's owner, so a setting the worker left in `.git/config` never runs
as root.

Labels and authority. Without a separate user, a name is a label: `--by ian`, `WK_ACTOR` and `WK_ROLE` are things any
process of the same user can say, and the state file is a file that user can write. `wk` refuses recording commands
to anything running inside `wk run`, which keeps honest agents on the path and stops nobody determined. Authority
that is actually enforced comes from three places only: the operating system (a separate worker user cannot write
`.work/`), CI on a fresh clone (checks re-run, protected files compared), and GitHub (who may approve a change to
`.work/` and `.github/`, who may merge). Owner approvals are not signed; with a separate worker user they do not need
to be, and without one a signature would only move the question to who can read the key.

## Decisions and budget

`authority.owner_only` (default: spend, deploy, publish, merge-default-branch, delete, look, scope, permissions)
names decision kinds only the owner or `authority.delegates` may answer; `authority.agent_may` grants standing
permissions such as `approve-requirements`. An unanswered decision blocks only the tasks that `needs` it; `next()`
returns `ask-owner` once nothing else can run. `budget.max_attempts`, `max_cost_usd` (from `wk cost`) and
`max_iterations` stop the loop; `scope.allow` limits files.

## Known limits

- Without a separate worker user, pins, approvals and evidence live in a file the agent can edit: a consistent
  forgery is caught only by review of the `.work/` diff. Make that review the owner's with GitHub CODEOWNERS on
  `.work/` and `.github/` (`migration.md`), or run with `--worker-uid`.
- Agents run by `wk run` are refused `verify`, `review`, `review-plan`, `approve`, `reconcile`, `reopen` and `start`
  (`WK_ROLE`). That is a courtesy, not a boundary: see "Labels and authority".
- Which version of a workflow file GitHub runs for a pull request that edits it was not settled by the documentation
  read on 2026-12-07; treat the workflow as editable by the pull request and protect it with the settings above.
- Rules 6 to 9 catch a missing reason, a repeat and work the checks show is not needed. They do not catch a task
  that is plausible, unnecessary, and whose requirement is not yet met by anything else: that is the plan reviewer's
  and the owner's call.
- `wk check --rerun` runs the repository's checks in CI; checks that need secrets or a display must be written to run
  there or marked `human`.
- Cost: `wk run` records what Claude Code reports. Codex prints no cost, and an agent killed at its time limit or with
  the run reports none either, so that spend is only what `wk cost` is told and `max_cost_usd` cannot see it.
- With a separate worker user the loop commits its state but does not push (`--push` is refused there: the hooks and
  git settings are the worker's). That host is then the one place the state lives until someone pushes the branch.
- Stopping an agent a dead driver left behind needs `ps`; where it is missing nothing is stopped (an unidentified
  process is never signalled), and the old agent can still be at work beside the new one.
- Lock takeover: two processes that both find the same dead owner can, in a narrow window, each move the other's
  fresh lock aside. A reviewer's 150 multi-process rounds did not hit it; it is not ruled out.
- Run against live models: Claude and Codex, the pilot's six cases in up to three arms
  (`docs/evidence/live-acceptance.md`: every case passing, on Claude after three faults it found were fixed, on
  Codex first time). Codex ran as `codex exec -m gpt-6.2-sol ...` given as the agent command, not as the bare
  `codex` preset. A complex-tier run with real judges followed on Claude (`docs/evidence/2026-12-08-live-complex.md`:
  a planted unneeded task refused by the plan reviewer, a planted flaw refused in code review, both repaired, a
  decision settled; it passed on its second attempt, after three more faults were fixed). The separate
  worker user ran with a real model on Codex, 2026-12-09: a whole small managed run, and the planning of the complex
  case (`docs/evidence/2026-12-09-live-worker-user.md`). Not yet under it: a code review, its repair and an agent's
  decision, because on Codex the plan review of the complex case refused every plan it was shown (ten in two runs)
  and only the launch budget ended it. The loop now stops for the owner after three refusals in a row (rule 9 above),
  tested with a scripted reviewer nothing satisfies; that rule has not been run against Codex. Windows names are in the allowlist but untested, and stopping an
  agent a dead driver left behind is not done on Windows.
- The Claude preset starts agents with `--permission-mode acceptEdits`, which approves edits only: "other shell
  commands and network requests still need an `--allowedTools` entry or a `permissions.allow` rule"
  (https://code.claude.com/docs/en/headless). A builder in a project without such rules cannot run the tests itself
  or commit (seen in every managed run of stage 2); the loop runs the check and makes the commit. It cost one case
  two attempts, when a builder took a refused command for done; the builder's prompt now says what it can count on.
  A project that wants its builders to test adds its test command to `permissions.allow` in `.claude/settings.json`.
- `wk run` resumes from the file after any kill, but nothing starts it again by itself: a timer, the Yunagi Hours
  service or a cloud routine must (see Continuation). The in-session Stop hook lasts only as long as its session.
- How a real agent ends at a usage limit (a non-zero exit, or `is_error` in its JSON) is assumed, not yet observed.
- Locks are per machine: two machines driving one branch are stopped by git (the second push is rejected), not by the lock.
- Parallel builders need git worktrees, so a project whose checks need untracked local files (an installed
  `node_modules`, a `.env`) must build them in the task or stay at `--parallel 1`.
- Codex CLI hooks run only after the user trusts them; until then Codex continuation is `wk run` or a new session.
- No LICENSE file for work-kit's own code yet: choosing one is the owner's call (the plugin directory requires one;
  Claude Code and Codex do not).
