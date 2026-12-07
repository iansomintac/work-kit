# Assessment: work-kit v0.1 against what it is for

Date 2026-12-07. Evidence is marked **measured** (a command run for this assessment; the command or file is named),
**audit** (a number from the Yunagi Hours audits, with file:line in that repository) or **read** (a published source,
linked). The component-by-component list is `inventory.md`.

## Sources

- Yunagi Hours audits: `docs/evidence/2026-11-06-local-audit.md` (7 real runs checked against the run loop) and
  `docs/evidence/2026-11-12-system-audit.md` (four read-only audits of rules, hooks, PM loop, sessions). Companions:
  `docs/pm/overnight/2026-11-07-postmortem.md`, `brain/shared/research/24h-stops-were-waits-not-failures.md`.
- Platform facts, checked on the CLIs installed here (Claude Code 2.1.337, Codex CLI 0.162.0) where possible, else
  from the docs: Claude Code memory and plugins (code.claude.com/docs/en/memory, /plugins-reference, /hooks); Codex
  AGENTS.md, skills, hooks, plugins, rules, `codex exec` (learn.chatgpt.com/docs/..., developers.openai.com/codex).
- Practice: Anthropic, "Effective harnesses for long-running agents" (anthropic.com/engineering); OpenAI, "Harness
  engineering" (openai.com/index/harness-engineering); GitHub Spec Kit `analyze` (github.com/github/spec-kit);
  Kiro specs (kiro.dev/docs/specs, read from search results only); the Ralph loop (github.com/snarktank/ralph);
  LangGraph durable execution (docs.langchain.com); reward-hacking studies (arxiv.org/abs/2605.21384, abstract read).

## What v0.1 is

A Claude Code plugin built one way from the Yunagi Hours repository (`tools/kit/manifest.json` copies live files and
rewrites names): 13 skills, 5 agents, 12 hook scripts (14 hooks.json entries) on 7 events, a run-log CLI, a 20-module brain, a setup script
that writes a block into `~/.claude/CLAUDE.md`, and per-project state in a git-excluded `.kit/` folder. All 49 hook
payloads (41 on main, 8 in open PR #2) behave as their names say (**measured**, by running each).

## What works, and is kept

| Practice | Evidence | v0.2 |
|---|---|---|
| A separate check decides done, not the builder | The runs that kept the checker step merged clean; the ones that skipped it are the audit's main finding (**audit**, local-audit:54-64) | Kept, and made mechanical: `wk verify` runs the check; a claim never changes state |
| Retry once, then park, keep building what does not depend on it | Matches every harness read; parking bounded the worst nights (**audit**, postmortem:39-41 shows what happens without a cap) | Kept: `max_attempts` (default 2), dependants blocked, independent tasks continue |
| Test first, systematic debugging, verification before claims | Upstream skills, used daily; nothing in the audits against them | Kept unchanged (brainstorming's hand-off repointed) |
| No push to the default branch, no force push | The one hook that blocks rather than nudges; payloads pass (**measured**) | Kept as `wk hook pre-tool` (same parser) |
| Spec before plan for big work | Spec Kit, Kiro and Anthropic's harness all define done first (**read**) | Kept, with structure: asks → requirements → acceptance → approval → tasks |
| Fresh context per task | Ralph, Anthropic's harness and OpenAI's post all use it; it is what keeps a long run's context small (**read**) | Kept in `wk run` (one fresh agent per step), not mandated for every read |

## What failed or is missing

| Gap | Evidence | v0.2 answer |
|---|---|---|
| False completion: the checker step was skipped under pressure | 4 of 6 runs with logs had a task with no judge row (**audit**, local-audit:54-64) | A task becomes `verified` only from evidence `wk verify` recorded; CI's `wk check --rerun` re-runs it |
| No requirement traceability: tasks traced to plan sections, not to outcomes; nothing detected an unrequested task or an uncovered requirement | v0.1 plans are markdown with `### Task N`; no requirement ids exist (**measured**, `plugin/skills/writing-plans`) | Asks → requirements → tasks with ids; `wk validate` fails on uncovered asks or requirements and unjustified tasks |
| Task list finished ≠ outcome achieved | Nothing in v0.1 re-checked the goal after the last task; the done check was a manual step (**audit**, system-audit:76 "a manual CLI nobody calls") | `wk reconcile` re-runs every must acceptance check; `next` says `gap` until they pass |
| Continuation depended on one long chat session | ~6 h with no lead when the successor chain hit depth 8; the lead reached 400k tokens by 09:30Z (**audit**, postmortem:23-44) | State is a committed file; `wk next` is deterministic; any session, `wk run` or the Yunagi service continues it |
| Local-only state | `.kit/` is excluded from git: invisible to CI, to another machine, to a cloud session and to reviewers; OpenAI: "anything outside the repo is invisible to agents" (**read**) | `.work/<id>.json` is committed on the work branch; only `.work/.local/` (logs) is ignored |
| No verified record of reviews or cost | 0 runs had a final-review verdict file; usage "not measured" in every row of 6 logs (**audit**, local-audit:65-70) | Evidence (commit, exit, output hash), reviews and costs are fields of the state file; `null` never silently 0 |
| Gates that were not gates | A locked test was edited and merged (#412); stacked PRs passed; merges ungated by CI (**audit**, system-audit:55-57, local-audit:105-111) | The gate is CI (`wk check --rerun` as a required check) plus branch protection; hooks only give early feedback |
| Human waits dominated stops | 118 waits on the owner vs 22 failing checks in 253 stops (**audit**, 24h-stops note:11) | Only owner-only decision kinds stop work, and only the tasks that need them; requirement approval is the one standing human step for complex work |
| Claude Code only | No AGENTS.md, no Codex path; 7 of 12 hooks use Claude-only events (**measured**, inventory) | AGENTS.md is the source; one plugin root loads in both tools (**measured**: `codex debug prompt-input` lists the skills) |
| Source of truth ran the wrong way | The kit is generated from Yunagi's live files; PR #2 was made in the kit and would be lost on the next build (**measured**: `kit-src/` lacks it) | work-kit is canonical; Yunagi consumes it (`yunagi-integration.md`) |

## What is redundant

| Redundancy | Evidence | v0.2 |
|---|---|---|
| Four overlapping hand-off and progress mechanisms (session-stop at a token line, delegate-nudge, compact-state, task-boundary in PR #2) over three files | **measured**, inventory | One state file and two hooks (session start prints `wk status`; stop continues while `wk next` has agent work) |
| Three hooks on every Bash call, one on every tool call, and a test run after every edit | old hooks.json: delegate-nudge on `*`, commit-health on Bash, edit-tests on Edit/Write; each Node hook costs 51-61 ms (**measured**, 20 runs each) | One hook on Bash (~70 ms), none on other tools |
| Planning spread over four skills and an agent (brainstorming, write-spec, writing-plans, plan-writer) and running over two (talk-and-run, subagent-driven-development) | 13 skills, ~1,192 always-on tokens (**measured**, `claude plugin details`) | One `work` skill; 5 skills, ~526 always-on tokens (**measured**) |
| Advisory nudges presented as enforcement (agent-model-gate only nudges in the kit; skill-check, sourced-stop, subagent-short) | **measured**, payload runs; system audit lists rules restated 3-5 times that then drifted (system-audit:34-39) | Removed; the rules they nudged are one line each in the method |
| The brain inside the method plugin | Cited in 1 of 234 lead decisions (**audit**, system-audit:83); 25 files the method never needs | Moved to `extras/brain`, opt-in |

## The seven conventions

| Convention | Verdict | Why |
|---|---|---|
| One objective, exactly two sessions (talk, then run) | **Replace** with size tiers | Right for complex work (define done with the owner, then execute), ceremony for simple and standard work. v0.2: simple = no state; standard = one session; complex = approved requirements before tasks, any number of sessions, none of them special. |
| Mandatory fresh subagent for every read, plan section, build and review | **Replace** with a rule: delegate when the output is large and the conclusion small, or when independence is the point | Fresh context per *task* is supported by every harness read; per *read* it adds a dispatch and a summary loss for small reads, and the audits show context burn came from status chatter, not reads (postmortem:42-44). Independence is kept where it matters: `wk verify` and a different-agent review. |
| Fixed limit of 8 steps per task | **Replace** with "the smallest change with its own passing check that a fresh agent can finish from its packet" | No source found for a fixed count (**read**: none of the harnesses use one). The property that matters is one verifiable check per task. |
| Persistent AI coordination (a lead session that stays up) | **Replace** with durable state and a stateless loop | The lead's chain was the night's single point of failure (postmortem:23-29). `next()` is a pure function of the committed file; the loop can be killed and restarted (tested: `conformance.test.mjs`, crash and resume). |
| Local-only project state | **Replace** with committed state | Required for resume on another machine, for CI to enforce anything, and for Yunagi to read it. Logs stay local. |
| Hook-based enforcement | **Narrow** | Hooks can be bypassed (subagents, `--bare`, editing the hook; local-audit:34) and run only in one tool. Enforcement moves to the contract (`wk` refuses invalid transitions) and CI (`wk check --rerun`); hooks keep only what needs to act inside the session: continuation, the status line at start, and push safety. |
| Mandatory human review of visual changes | **Replace** with risk-based acceptance | Measurable visual properties become `run` checks (screenshot exists, element visible, size); taste stays a `human` acceptance the owner approves. In Yunagi, the owner keeps every look call (its CLAUDE.md "Acceptance belongs to Ian"); the change is that a look call blocks only the requirement it belongs to, not the run. |

## Enforcement: the minimum reliable mechanism for each requirement

| Need | Mechanism | Native or ours | Why not something else |
|---|---|---|---|
| Requirement-to-task traceability | `validate()`: asks covered, must requirements testable and covered, tasks traced or declared prerequisites | Ours (~60 lines) | No native feature in either tool; Spec Kit's `analyze` is advisory and Spec-Kit-only |
| Dependency ordering | `start()` refuses unverified dependencies; cycle check | Ours | Claude Code's task tools have no cross-session persistence; Codex has none |
| Independent verification | `verify()` runs the check; review by a different actor; CI re-runs | Ours + CI | An agent reporting success is the documented failure (reward hacking, **read**) |
| Protected completion | `status: done` only from a passing `reconcile()`; `integrity()` in CI rejects state without evidence | Ours + CI (required check) | A hook can be bypassed; branch protection cannot, within the repository |
| Automatic continuation | `next()` + Stop hook (in-session), `wk run` / `drive()` (unattended), any new session | Native hooks + a small loop | A long-lived chat is what failed |
| Failure recovery | `doing` tasks resume first; atomic state writes; driver re-reads state every step | Ours | A workflow engine (Temporal etc.) would add a service for what one file gives |
| Goal reconciliation | `reconcile()`; `gap` action | Ours | Nothing native |
| Authorized decision delegation | `decide()` with owner-only kinds, `delegates`, `agent_may`; `ask-owner` blocks only dependent tasks | Ours | Tool permission prompts are per command, not per decision |
| Budget and scope | attempts, `max_cost_usd`, `max_iterations`, `scope.allow` checked in `verify()` | Ours, plus native deny rules and sandboxes for tool access | Native permissions cover commands, not spend or file scope per initiative |

External orchestration added: none. `wk run` is a 90-line loop over the two CLIs' own headless modes.
