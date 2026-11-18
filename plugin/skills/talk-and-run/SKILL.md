---
name: talk-and-run
description: The owner's method for an objective - the talk (brainstorm and spec with the owner) then the run (a Claude Code workflow in the lead's session - plan, workers, checker, progress log, retry once, park after two strikes, merge gate; stops only for the owner). Use when starting or resuming a talk or a run, when writing a plan, a progress row or a hand-off.
---

# Talk and run


## Why this exists

A project's own process (lane locks, change gates, look gates) is not a substitute for general engineering skills (brainstorming, tests first, checks that can fail). Without them, three tools were once built in one session with no design step and no tests first, and one shipped a dedupe that reported 17 live candidates where there were roughly 0. Use both.

## Roles and models

| Role | Model tier | Does |
|---|---|---|
| Talk session | Frontier (today Claude Opus) | Brainstorm and spec with the owner |
| Run lead | Frontier | Coordinates only: runs the workflow, records, re-runs checks, stops for the owner. Never plans or builds in its own context |
| Helpers (plan-writer, implementer, checker) | Next tier down (Sonnet); Haiku only for typing code the plan already contains | One task each, fresh context |
| Final whole-branch review | `final-reviewer` (frontier) | An independent whole-branch review, read by the lead |

Opus leads, Sonnet helps. The role agents are in the plugin's `agents/` folder (checker, implementer, final-reviewer, plan-writer, research); the role file sets the model and tools. A helper that is not one of them names a model in its dispatch.

## One objective, two sessions

One objective, two sessions: the talk and then the run. The run is a Claude Code workflow inside the lead's session (`RUN-LOOP.md` in this skill's folder).

- The talk (brainstorm and spec) needs the owner in the conversation, so it is a session of its own.
- Each helper writes its result to files and to the progress log, and replies in at most ~10 lines: status, commit, check-output summary, evidence path.
- A fresh checker follows each build task, and the workflow re-runs the check command itself. The progress log, not the transcript, is the memory.
- The run ends with the final whole-branch review, then the merge (RUN-LOOP.md section 3).

Specs: `docs/superpowers/specs/`; plans: `docs/superpowers/plans/`.

### The talk

1. Read the objective verbatim and the project's own instructions (README, AGENTS.md, CLAUDE.md, GOAL.md).
   Gate (when the project's brain has a roadmap page): `BRAIN_ROOT="${CLAUDE_PLUGIN_DATA}/brain" node "${CLAUDE_PLUGIN_ROOT}/bin/brain.mjs" gate "<objective>" --project <name>`. Exit 0 with `NEXT step` or `DONE step` proceeds; `NOT NEXT step` or exit 3 (`NOT ON THE ROADMAP`, paused, dropped): ask the owner; exit 4 (`NO ROADMAP`): proceed and note "gate not applicable".
2. Classify: spike (a question, answer only), bounded (small change to existing code: short design in chat, approval, build), or architectural (the full path below). When unsure, take the heavier.
3. Probe before spec. Any count, threshold or cost the spec will carry comes from a read-only probe on the real data, run now. Delegate big reads to a helper; spot-check 2 of its figures.
4. Questions to the owner: one at a time, multiple choice, recommendation first, under a short header, through AskUserQuestion with one (Recommended) option. Before a question with options, research how established tools handle it (the `research` agent) and put the sources in the option text.
5. Present 2-3 approaches with trade-offs, then the design in short sections; get his approval.
6. Write the spec (`YYYY-MM-DD-<topic>-design.md`). It records the owner's verbatim rulings, which evidence was measured and which only read, scope and out-of-scope, and success criteria with a stated prediction and the result that would disprove it.
7. Self-review the spec (placeholders, contradictions, ambiguity, scope). The owner reviews; fix; he approves.
8. A `plan-writer` agent writes the plan in the RUN-LOOP format; a fresh reviewer agent reviews it.
9. Push and merge rights are whatever the owner has granted for this repository; anything outside them stops for the owner. Paid runs a plan lists need the owner's yes for the spend, up to their total.
10. Commit spec and plan, then start the run (below) and tell the owner after.

## The run

The run is a Claude Code workflow the lead runs in its own session; the full contract is `RUN-LOOP.md` in this skill's folder. In short:

1. `node "${CLAUDE_PLUGIN_ROOT}/bin/run-log.mjs" init <run>`; the progress log is `.kit/runs/<run>/progress.md`.
2. Per task, in plan order (tasks marked `Depends: none` may run in parallel): an `implementer` worker with the task packet; the workflow runs the `Check:` command; a fresh `checker`; the lead writes one row per helper run through `run-log.mjs` (helpers write none; they cannot see their own count) with the tokens the Agent result reported (`subagent_tokens`) or `--tokens unknown --why "<reason>"` (a tokens unknown row); a row a workflow agent already wrote gets its tokens later from `--role usage --tokens N`.
3. `Look: true` tasks: take captures and have a fresh reviewer open every frame; the PR opens as a draft and stays `awaiting` the owner (RUN-LOOP section 4). Use the `build-a-unit` skill for each unit. Start each implementer with `isolation: "worktree"` when the project is a git repository.
4. A failed check gets one retry with `PREVIOUS ATTEMPT FAILED: <reason>. Fix the cause; do not repeat the same approach.` A second failure parks the task (`run-log.mjs strike` writes `parked / two strikes`); dependants are `blocked`; keep building what does not depend on it.
5. Final review: `final-reviewer`; a P0/P1 finding goes to a fixing session. Fix round, re-check.
6. Evidence doc with numbers: `docs/evidence/YYYY-MM-DD-<topic>.md`.
7. The full suite once, then merge only when the required GitHub checks are green and the review says `Verdict: no open must-fix` (RUN-LOOP section 3).

A separate cloud session (`create_session`) only for heavy compute, a single step over ~2 h, or real parallel big work, with the reason in its progress row.

### The task packet

When it dispatches a role, the lead writes only this packet; everything constant lives in the role file:

```
Outcome: <one sentence: what is true when this is done>
Files: <exact paths to create or change>
Acceptance: <the check command> -> <its expected output>
Budget: <helper token cap>, <tool-call cap>
Brain entries to read: <ids, or none>
Reply-to: <the progress row or file the report goes to>
```

For a `checker` the Acceptance command pipes through `grep` or `tail` and never redirects to a file; when the check needs the parent commit's code, the packet gives the path of an export the lead made.

## The run's stops

The run stops only for the owner, and tells him when it does: his yes on the spend a plan lists; a push or merge the owner has not granted; spend beyond what he approved; a decision only he can make; a parked task whose debug round found no proven fix.

- At every stop: PushNotification (under 200 characters, no secrets), then ask in the session under a short header.
- Look calls are batched: file captures for him, keep building what does not depend on them, ask for all of them at the end of each stage.
- A step the owner parked, or one auto mode refused once, is parked: not retried and not worked around.
- Approval in one context does not carry to the next; a yes covers what it named.

### Two strikes


1. No third attempt at either approach. Keep building tasks that do not depend on this one.
2. One debug round: a fresh agent on the frontier model, never the one that failed (`systematic-debugging` skill): reproduce the failure on demand, list 2-4 causes each with a cheap experiment that could disprove it, run them.
3. Research, in order: our own spec, the owner's rulings, the brain; then targeted outside sources on the exact error.
4. Two fixes, one conventional and one unconventional, each tried on a scratch copy and judged by the failing check plus cases that must still pass or still be refused. Never edit the failing check, a locked spec line or a guard to get a pass.
5. Keep the winner if it passes; otherwise, or if it needs the owner's ruling, money or a scope change, stop for the owner with the evidence.

## Checks that cannot cheat

- Red before green: a task's new or changed test must fail on the parent commit and pass on the task's commit. A test that passes both ways is vacuous; reject it.
- Locked files: tests, thresholds and check scripts named in the plan may not change in a task without the owner's ruling; the checker diffs them.
- Prove the check can fail: a check is only evidence if a control (feature off, old commit) makes it fail. Fingerprint captures and outputs (count, hash, matched-file count).
- Re-run, do not re-read: the lead verifies by running the check, not by trusting a report.
- Noisy numbers: for timings, alternate before and after runs (for example 5 each), take medians, and stop for the owner if the baseline's own spread exceeds the allowance.

## Cost

The lead writes one row per helper run, each with its tokens (`--tokens N`, a positive number, or `--tokens unknown --why`; a later `--role usage --tokens N` row for a helper already logged), and model and wall time where a tool reports them; dollars only where a tool reports them, else `not measured`. Never estimate into the cost column. A live `claude` run states its cost before and after.

## Context stop and hand-off

Near its context limit (about 400000 tokens) the lead finishes the current task, starts no new one, writes `.kit/resume/<job>.md` (with a `## Awaiting` list of pending reviews and CI), commits, pushes its branch and stops. Before the hand-off commit, run `brain capture` (brain skill) and act on its lines. The successor resumes from the progress log.

## Small tasks, cheap seats

Tasks of at most 8 steps; re-reviews on Sonnet; transcription on Haiku; the top model for design judgement and the final review only; logs to files, never into context. Mid-task run only the tests for the files touched; the full suite once at the end.
