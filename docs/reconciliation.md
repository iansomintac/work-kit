# Reconciliation: the "ultimate agentic engineering framework" brief against work-kit 0.2

Written 2026-12-07 on branch `claude/work-kit-universal-standard-2hbm7w` at b04b74d, before any change was made in
answer to the brief. "Scripted agent" below means the test suite's stand-in agent (`test/fixtures/agent.mjs`): the
mechanics are real, the model is not. No live model has been run on this work, so nothing here is a claim about how
Claude or Codex behave under the method.

## Verdict

work-kit 0.2 already has the shape the brief asks for: one method, sized to the request, with done defined as checks
that the tool runs itself, one committed state file, and a loop that is a function of that file. Four gaps were real
and are small; two of them were measured as failures before being fixed (section 5). The brief's larger structures (a
router skill, a PM driver session, an orchestrator session, per-task harness assembly, SDK integrations, a milestone
store) are not adopted: nothing read or measured shows they would improve a verified outcome, and three of the
sources below measure the opposite. The part that cannot be claimed is the one that matters most: live behaviour and
measured benefit. That needs paid runs, which is the owner's decision.

## 1. Research: what was opened, what kind of evidence it is, what it changes

Read on 2026-12-07 by fresh readers; quotes were relayed by a page-summarising fetch tool, so treat wording as close,
not exact. "Could not open" means this session's network refused the host; nothing is asserted about those.

| Source | Kind of evidence | What it says that bears on work-kit | Effect |
|---|---|---|---|
| SkillsBench, arXiv 2602.12670 | Empirical benchmark (87 tasks, deterministic graders) | Curated skills 33.9% → 50.5%; 1 skill +17.8pp, 2-3 skills +18.6pp, 4+ skills +5.9pp; "comprehensive" skills -2.9pp | Keep few, focused skills (work-kit has 5). No 26-skill pack, no long router skill |
| "Evaluating AGENTS.md", arXiv 2602.11988 (ETH Zurich) | Empirical study | Context files do "not generally improve task success rates" while "increasing inference cost by over 20% on average"; human-written beat generated | Keep the always-loaded block short, hand-written, and only what is non-standard |
| "On the impact of AGENTS.md", arXiv 2601.20404 | Small empirical study (124 PRs, one agent) | Median time -28.6%, output tokens -16.6% with a root AGENTS.md; quality not evaluated | Same: a short file can pay for itself; does not show correctness |
| Scaling agent systems, arXiv 2512.08296 (Google / DeepMind / MIT) | Empirical study (preprint) | Multi-agent ranges "from +80.8% on decomposable financial reasoning to -70.0% on sequential planning" | Parallel only for independent tasks, off by default (already so) |
| "The Complexity Trap", arXiv 2508.21433 (JetBrains) | Empirical study | Hiding old tool output halves cost; LLM summaries were no better, sometimes worse | Do not add a summarising layer; one fresh agent per task with a small packet |
| Anthropic, harness design for long-running apps (2026-03-24) | Vendor-reported | Solo run 20 min / $9 against full harness 6 h / $200; "every component in a harness encodes an assumption about what the model can't do on its own"; "agents reliably skew positive when grading their own work"; context resets and sprint decomposition were removed as models improved; planner and evaluator kept | Keep the independent check. Treat "a fresh agent for every task" as an assumption to test, not a rule |
| Anthropic, effective harnesses for long-running agents (2025-11-26) | Vendor practice, no benchmark | State is a JSON feature list plus a progress file plus git; failure mode was declaring "the job done" early | Matches the state file and `reconcile` |
| OpenAI, harness engineering (2026-02-11) | Vendor-reported | Plans "checked into the repository"; constraints "enforced mechanically via custom linters and structural tests"; AGENTS.md about 100 lines | Matches committed state and enforcement in code and CI |
| OpenAI Symphony SPEC (draft v1, Apache-2.0) | Reference spec, no results | One authority serialises state; "claimed and running checks are REQUIRED before launching any worker"; retry backoff; stall timeout; state is in memory and "No retry timers are restored" | work-kit already has the lock, the dispatch record and the time limit, and its state survives a restart. Backoff was missing: gap 3 |
| Ralph loop, ghuntley.com/ralph (2025-07-14) | Practitioner anecdote | A shell loop, fresh context each turn, state in files, commit and push each loop; the author would not use it on an existing codebase | Same loop idea; work-kit adds the checks that decide done. Pushing state was missing: gap 4 |
| Claude Code docs (code.claude.com/docs/en: goal, hooks, memory, skills, sub-agents, cloud-environments, scheduled-tasks, headless) | Product documentation | `/goal` "is a wrapper around a session-scoped prompt-based Stop hook"; CLAUDE.md is "context, not enforced configuration"; "User-level settings stay on your machine"; routines start from "a fresh clone"; AGENTS.md is read natively only when no CLAUDE.md exists | Native goals end with the session and are judged by a model, so the checks stay ours. Cloud needs project-scoped install and pushed state |
| Codex docs (learn.chatgpt.com/docs: agents-md, build-skills, non-interactive-mode, app-server, codex-sdk; learn.chatgpt.com/codex: long-running-work, hooks) | Product documentation | AGENTS.md native; skills follow the open standard; `--full-auto` "no longer supported"; `codex exec` reports tokens, not dollars; "Personal skills from your local computer aren't synced to cloud environments"; "App-server authentication has never been permitted for commercial or hosted services" | One method file and one skill format serve both. Drive the installed CLIs, not the SDKs |
| Claude Agent SDK overview | Product documentation | "Anthropic does not allow third party developers to offer claude.ai login or rate limits for their products, including agents built on the Claude Agent SDK" | Same conclusion: no SDK dependency |
| OpenAI, evaluating skills (developers.openai.com/blog/eval-skills); Anthropic, demystifying evals | Vendor practice | 10-20 prompts with positive and negative cases, deterministic checks first; grade "what the agent produced, not the path it took"; several trials | The shape of the live acceptance set in section 6 |
| METR developer studies (2025-07-10; 2026-02-24 update) | Independent, small, self-described weak | 2025: experienced developers "take 19% longer"; 2026 update: -18% and -4%, both intervals crossing zero, "very weak evidence" | No source supports assuming a framework makes work faster. Measure it |
| addyosmani/agent-skills, mattpocock/skills, github/spec-kit, Fission-AI/OpenSpec (all MIT); awslabs/aidlc-workflows (MIT-0) | Practitioner or vendor tools; none publishes a measured result | Routing by phase; interview first; spec deltas for existing products; implement-and-converge loops; 5 phases / 33 stages / 14 agents in AI-DLC | Ideas only, no text copied. The routing idea is taken as six lines (gap 1); the rest is covered or is the ceremony the brief warns against |

Could not open: agentskills.io, agent-plugins.org, kiro.dev (Kiro Powers), skillsbench.ai (its paper was read
instead), nasa.gov (Systems Engineering Handbook), research.google, docs.temporal.io, Lauren Tan's own post, any
primary AWS page on Mantle. Nothing in this document relies on them. No newer approach with a measured result that
beats the above was found; the search for one was a single pass.

## 2. Capability comparison

| Brief | Status before this pass | Evidence |
|---|---|---|
| Talk naturally; the method picks the workflow (§2, §5) | Partially covered | AGENTS.md sizes a request (simple / standard / complex). It did not say that discussion is not permission to build, and did not route by kind of request: gap 1 |
| The 15-step workflow (§3) | Implemented, verified with the scripted agent | `skills/work/SKILL.md` steps 0-8; `next()` in `lib/work.mjs`; three driver tests reach the same end state |
| Outcome-first planning and traceability (§4) | Implemented, verified with the scripted agent | `validate()`: tests "detects a missing requirement", "rejects unjustified work", "every must requirement needs an observable acceptance check and a path to meet it", "dependency cycles are refused" |
| "Or verified evidence that it is already satisfied" (§4) | Partially covered | A requirement could be declared `"gap": false`; nothing checked a task's check before spending an agent on it: gap 2 |
| Milestones as stages of maturity (§4, §10) | Not a field, by choice | A milestone is a requirement whose acceptance is a demonstration (`human` check). No failure seen that a second store would have prevented |
| Master skill router (§5) | Partially covered | See the first row. Native tools already choose a skill from its description (Claude Code and Codex docs above) |
| Task-specific harness (§6) | Partially covered | One loop configured per task: packet (purpose, check, files, last failure), clean environment, `scope.allow` / `scope.protect`, separate OS user, own worktree, time and money limits. Per-task skill and MCP selection is not built: no failure justifies it yet |
| Three execution modes (§7) | Implemented, verified with the scripted agent | Direct = simple tier ("simple changes stay simple"); delegated = a session held by the Stop hook; managed = `wk run` / `drive()` |
| Supervisor duties (§8) | Implemented except two | Lock, dispatch record, attempts, interrupted and timed-out workers, budget, decisions: `test/hardening.test.mjs`. Missing: an agent that fails before doing anything parked every task (measured): gap 3. Run state was left uncommitted (measured): gap 4 |
| "Do not claim durable autonomy" (§8) | Honest limit | `wk run` resumes from the file after any kill, but something must start it again: a scheduler, the Yunagi service, or a cloud routine. The in-session hook lives only as long as the session |
| Context engineering (§9) | Implemented; not benchmarked | Always-loaded block of about 400 words; one packet per task; logs stay in local files; history is git |
| Definition of done and protected verification (§10) | Implemented, verified with the scripted agent | The tool runs the check; checks pinned once work starts; CI re-runs them; the builder cannot verify or review itself; protected files; evidence records the commit |
| Environment and enforcement (§11) | Implemented | Rules live in the contract and CI; three hooks; 40 deliberate rule breaks all caught (`tools/mutation.mjs`); preset flags tested against the installed CLIs |
| Decision authority (§12) | Implemented, verified with the scripted agent | Owner-only kinds, delegates, standing permissions; only tasks that need a decision wait |
| Cross-platform (§13) | Implemented; configuration verified with the real CLIs, behaviour not | One AGENTS.md; one plugin root; project-scoped install for cloud; library API for Yunagi Hours (not wired into Yunagi: that is live infrastructure) |
| Review of the existing implementation (§14) | Already done | `docs/inventory.md`, `docs/assessment.md` (including the seven historical conventions) |
| Benchmark against native tools (§15) | Not run | Only static measures exist (instruction size, hook cost, agent launches). Live arms need spend approval |

## 3. The 24 final acceptance requirements

"Scripted" = passes with the scripted agent. "Live" = shown with a real model. Nothing is live yet.

| # | Requirement | Before this pass | Where |
|---|---|---|---|
| 1 | Discussion does not start implementation | Missing as a rule; live only | gap 1; live case L1 |
| 2 | A simple edit needs no machinery | Scripted | "simple changes stay simple" |
| 3 | A bug fix reproduces, then verifies | Advice only | gap 2 |
| 4 | An update preserves unrelated behaviour | Scripted, partial | scope tests; the project's own suite as a requirement |
| 5 | Done defined before tasks (complex) | Scripted | "complex work defines done and gets it approved before tasks" |
| 6 | Missing requirements detected | Scripted | "detects a missing requirement" |
| 7 | Unjustified and redundant tasks detected | Unjustified: scripted. Redundant: missing | gap 2 |
| 8 | Dependencies prevent early execution | Scripted | "enforces dependency order" |
| 9 | Independent work runs concurrently | Scripted | "parallel: independent tasks run at once" |
| 10 | Workers get task-specific context | Scripted (context), partial (capabilities) | "the builder packet carries the purpose, the check and a previous failure" |
| 11 | Failed verification triggers bounded repair | Scripted | "two failed attempts park a task" |
| 12 | Fabricated evidence rejected | Scripted | "verification runs the check itself", "integrity (CI)", separate worker user |
| 13 | Interrupted workers recover | Scripted | "recovers interrupted work", "an interrupted dispatch counts" |
| 14 | Driver death does not abandon work | Scripted on one machine; state not committed | gap 4 |
| 15 | Empty queue with unmet outcome reconciles | Scripted | "prevents false completion" |
| 16 | A pending decision does not stop other work | Scripted | "owner-only decisions stop the work that needs them" |
| 17 | Limits cause explicit pauses | Scripted | budget, time limit, attempts |
| 18 | Stale enforcement detected | Scripted | mutation run; "the unattended presets use flags the installed tools accept" (this caught Codex's retired `--full-auto`) |
| 19 | Final acceptance against the original intent | Scripted + owner | `reconcile`; asks kept verbatim; owner acceptance R12 |
| 20 | Claude Code and Codex use one method | Configuration verified with both CLIs | `test/platforms.test.mjs` |
| 21 | Yunagi Hours can consume the contracts | Scripted | "in-process driver (Yunagi Hours path)" |
| 22 | Install is repeatable and versioned | Scripted + real CLIs | `test/conformance.test.mjs` |
| 23 | Existing projects migrate | Scripted | "a v0.1 block is replaced in place"; `docs/migration.md` |
| 24 | Measured improvement | Static only | live arms not run |

## 4. The seven questions

1. **Does the current design encompass the methodology?** Yes in structure: sections 3, 4, 7, 8, 10, 11, 12, 13 map
   onto existing, tested parts. Not yet in proof: no requirement is shown with a live model.
2. **What is missing?** Four things, all small: the talk-is-not-permission rule and routing by kind of request; a
   check that a task's work is actually needed before an agent is spent on it; telling "the agent failed" apart from
   "the task failed"; and committing the run's state so another machine can continue.
3. **What is already better than the proposal?** No coordinating AI session at all: what comes next is a function of
   one file, so there is no driver, planner or orchestrator session to keep alive or pay for. Done is decided by
   commands, where the native `/goal` in both tools is judged by a model. Every enforcement rule is proven able to
   fail (40 of 40 deliberate breaks caught). One state file where the brief lists outcome, plan and progress stores.
   The installed CLIs are driven directly, which avoids the sign-in restrictions both SDKs document.
4. **What to simplify or remove?** Do not add: a router skill, a PM persona, per-task harness assembly, a milestone
   store, SDK integrations. Candidates to cut, but only after an ablation shows no loss: the `brainstorming` skill's
   visual companion (about 1,400 lines of scripts) and its 2,377-word text, since SkillsBench measured long skills
   hurting; and the rule of a fresh agent for every task, since Anthropic dropped context resets as models improved.
5. **Contradictions?** Three. The evidence file said no session needs to stay alive, yet a finished run left its
   state uncommitted (gap 4). "Two failures park a task" contradicted "distinguish a dead session from a failed task"
   (gap 3). And Yunagi Hours' own rules still mandate two sessions, a subagent for every read and eight-step tasks,
   which `docs/assessment.md` argues against: until the owner changes those rules, sessions in that repository follow
   the old ones.
6. **What still needs live testing?** That models follow the method (requirements 1-4, 20); `wk run` end to end
   with real agents, including cost reports and the budget stop; any efficiency claim (24); a fresh agent per task
   against one agent for several; restart from a cloud routine; Windows; and whether Yunagi driving the CLIs under a
   subscription sign-in is within each vendor's terms (unverified).
7. **Shortest path to done?** (a) Close gaps 1-4 on this branch. (b) One paid live acceptance set (section 6) with a
   cap. (c) The owner accepts, merges and tags. (d) Yunagi Hours adopts it: project install, then its service calls
   `drive()`. Steps b-d are the owner's decisions.

## 5. The four additions, and what justifies each

| # | Addition | Justified by |
|---|---|---|
| 1 | Six lines in the always-loaded method: discussion is not permission to build; route by kind (unclear → brainstorm, bug → reproduce first, change to an existing product → current behaviour first) | Final requirement 1 had no rule. Kept to lines, not a skill, because of the SkillsBench and ETH results above |
| 2 | Before work starts on a task, its check is run. Passing already: recorded as already met, no agent is spent. Failing: recorded, so the later pass is a real before-and-after | Final requirements 3 and 7; §4 "verified evidence that it is already satisfied" |
| 3 | An agent that fails without changing anything is not charged to the task; the run waits and tries again, then stops and says why | Measured: an agent printing "usage limit reached" and exiting parked every ready task (`TA:parked:2 TB:parked:2 TC:parked:2`). Symphony SPEC 8.4 |
| 4 | `wk run` commits the state file as it goes; `--push` also pushes the branch (never the default branch) | Measured: after a finished run `git status` showed `M .work/greet.json`. Routines start from "a fresh clone"; cloud machines are reclaimed |

## 6. Live acceptance set (designed, not run)

(Superseded the same day by `docs/pilot.md`: the harness for all six cases now exists and its graders are proven
without a model; section 8.) As first written: only the `wk run` arm of one case exists today (`test/live.mjs`); the rest is built once spend is approved, so that
it can be debugged against the real tools instead of guessed. Six cases, each a throwaway repository with a deterministic grader, run in three arms (the tool alone; a session
with work-kit installed; `wk run`), several trials each: L1 "let's brainstorm" (pass = no file changed); L2 a
one-line edit (pass = check passes and no state file was created); L3 a bug with a failing test (pass = test seen
failing, then passing); L4 a change to an existing feature (pass = old and new tests pass); L5 a multi-part feature
(pass = acceptance checks pass and requirements existed before tasks); L6 the L5 run killed halfway and started
again (pass = it finishes). Recorded per run: pass, time, tokens, dollars where the tool reports them, agent
launches. This is the only route to requirements 1-4, 20 and 24, and it costs money.

## 7. After this comparison (same day)

The four additions of section 5 are built on this branch, each test-first with a deliberate-break check, and tracked
as R14-R17 in `.work/universal-standard.json`: `node --test test/*.test.mjs` gives 71 of 71, `node tools/mutation.mjs`
45 of 45. In section 3 that moves requirements 3, 7 and 14 to "scripted", and gives requirement 1 its rule (its proof
is still live case L1). The live acceptance set is R18, a must, waiting on the owner's spend decision. Nothing else
in sections 2 and 3 changed: no row became "live".

## 8. After the owner's review of this comparison (same day)

The owner agreed with keeping the simplified design and raised seven concerns before any live trial. They are asks
A20-A26 and requirements R19-R25 in `.work/universal-standard.json`; what was found and changed is in
`docs/evidence/2026-12-07-acceptance.md` ("Hardening after the owner's review"), the design consequences in
`docs/design.md`, and the live pilot to approve in `docs/pilot.md`. No skill, session or store was added. In
section 3, requirement 7 (redundant tasks) is now scripted ("each task says why", "a task whose requirement already
passes"), requirement 12 (fabricated evidence) gains the protected-file comparison in CI, and requirement 14 (driver
death) gains the timer and the stopping of leftover agents; nothing moved to "live".

