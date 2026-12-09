# Live pilot, the complex case (2026-12-08): real judges, a refused plan and a refused review

Approved by the owner ("Yes" to: one more live case on your Claude subscription, a larger job with real reviewers,
one deliberately failed review, and the separate worker user, capped at 20 launches). Claude Code 2.1.339, model
`claude-sonnet-5-5`, the owner's subscription sign-in; nothing was charged, "usd" is the tool's estimate at API
prices. 13 real launches of the 20 allowed (5 in the first attempt, 8 in the second).

```
WK_LIVE=1 node test/live.mjs <dir> --tool claude --auth plan --launches 20 --model sonnet --cases L7 --arms C
WK_LIVE=1 node test/live.mjs <dir> --tool claude --auth plan --launches 15 --managed-launches 15 --model sonnet --cases L7 --arms C
```

## The case (L7 in `test/live.mjs`)

A complex-tier initiative for the same small feature, with the owner asking for the function's code to be read by
an independent reviewer. So that real judges have something they ought to refuse, two defects are planted by script
(`test/fixtures/plant.mjs`), and nothing else is scripted:

- the first plan is the scripted planner's and carries a task nobody needs (T9, "polish the wording");
- the first build of the function works for every name but one (`name === 'eve' ? 'go away' : ...`), so its check
  passes and only a reader of the code can catch it.

The plan reviewer, the planner who corrects the plan, the code reviewer, the builder who repairs the function, the
decider and the other builder are the real tool, started with the same command line as the preset. The pilot acts
as the owner: it approves the requirements and leaves two open questions, one an agent may settle (D1, a task waits
on it) and one only the owner may (D2, a spend).

## What happened

| attempt | result | seconds | real launches | usd (estimate) | what happened |
|---|---|---|---|---|---|
| 1 | **fail** | 70.0 | 5 | 0.3351 | the plan reviewer refused T9; the corrections then destroyed each other and the run stopped itself: "two planning rounds left the plan invalid". Nothing was built |
| 2 | pass | 91.2 | 8 | 0.4299 | after the fixes below: plan refused, corrected, re-approved by the owner, passed; flaw refused in review, repaired, accepted; D1 decided by an agent; done |

Attempt 2, from the run's own log and state:

- Plan review 1 (real): fail. "T9 ('polish the wording') is work nobody asked for: its why is only 'nicer to
  read', and it traces to R2 although R2 is already fully met by T2."
- Planner (real): dropped T9 and T0, and added a requirement for the review the owner had asked for. That changed
  the requirements, so the run stopped for the owner ("requirements changed since they were approved"); the pilot
  approved, and the run went on.
- Plan review 2 (real): pass.
- The planted function passed its check. Review 1 (real): fail. "src/greet.mjs special-cases name === 'eve' and
  returns 'go away' instead of 'hello, eve'. This violates R1 ... and is unrequested behavior."
- Builder (real) repaired it: `export const greet = (name) => \`hello, ${name}\`;`. Review 2 (real): pass.
- Decider (real) settled D1 ("show greet(name) with a one-line usage example"), recorded under its own name. D2,
  the spend, was left unanswered, as it must be.
- Second task built, outcome check met, state `done`, checkout clean, `wk check --rerun` passing.

## Three faults attempt 1 found, each fixed with a test

1. **A correction deleted what it did not mention.** The planner's instructions say "send only what you add or
   change", and tasks were merged that way, but asks and requirements replaced the whole list. One planner sent the
   requirement it had tightened and the other vanished; the next found it "never defined", added it back, and
   removed the first (their replies show it: one reports tightening R2, the next that "R1 was never defined"). Fix: `propose()` merges asks and requirements by id.
2. **A plan review failed the plan over open decisions**, which no planner can change (the planner said: "the result
   shape can't touch decisions"). Fix: the plan reviewer is told to judge tasks, requirements and checks, and that
   open decisions are not the plan's to settle.
3. **A planner could not ask for a review or name a decision a task waits on**: its instructions showed neither
   field, and a task it re-sent lost both. Fix: the instructions show `"review": true` and `"needs"`, and say that
   what is not sent is kept and that only what the problems call for should change.

Also fixed: the same role at the same step of a later run has the same name, and its log was written over (the
corrective planner's log of attempt 1 was lost that way). Logs are now added to.

## What this shows, and what it does not

- Shown with real agents: an independent plan review that refuses a plan, corrective planning, the owner's
  re-approval when requirements change, a code review that refuses work its check had passed, the repair, an agent
  settling a reversible decision and leaving a spend decision alone.
- **Not shown: the separate worker user with a real model** (shown since on Codex, in part:
  `2026-12-09-live-worker-user.md`)**.** In the session this ran in, Claude's sign-in is a file
  only root can read; started as the worker user, `claude auth status` reports `"loggedIn": false`. Giving the
  session's credential to another user would have defeated the protection being tested, so it was not done. The
  boundary itself (the worker cannot write state, read the driver's files or stop the driver) is tested with the
  scripted agent, as before. Showing it live needs an API key the worker can be handed, which is the owner's to
  approve.
- The planted defects were ones a careful reader should catch. This is one trial; it does not measure how often a
  real reviewer misses a subtler flaw.
- Not shown: Windows, a usage limit reached mid-run, a restart by cron or systemd itself.
