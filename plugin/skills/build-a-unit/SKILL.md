---
name: build-a-unit
description: Build one unit of work end to end — unit spec with bound acceptance checks first, then greybox, named checks, capture with fingerprint, review, post. Use when claiming a work item or starting any new feature, screen or stretch of work. Names the two steps that fail silently.
---

# Building a unit


A unit is the smallest thing the owner can judge: a screen, a mechanic, a lesson, a design change.


## 1. Spec before code

Before the first paid call, read what the brain holds on this area (the brain skill: `query` and `checklist`) and paste the relevant lines into the unit spec. If it holds nothing, write "no matching brain pages" there, so silence and never-ran do not look the same.

Copy `templates/unit.md` (in this skill's folder) to `units/<YYYY-MM-DD-slug>.md`. Fill it:

- **Requirements**: one line each, `WHEN <trigger> THE <thing> SHALL <result>`. If you cannot write the SHALL as something a program can observe, rewrite it — and record the rewrite under Substitutions.
- **Substitutions**: every requirement you rewrote, beside the words it arrived in, one line each:
  `- "<original>" → "<rewritten requirement>"`. This section is the whole of the fix. A rewrite that is
  not written down reads to the person who asked as if their requirement was accepted as they wrote it.
- **Acceptance**: exactly one line per requirement, bound to a named check that exists (a probe assertion, a test name). Leave the box empty; the checker ticks it after re-running the check, never you.
- **Predicted numbers**: every ratchet or measurement the unit will move, with the predicted delta. Step 5 holds you to it.

**Never refuse and stall on an unmeasurable requirement.** Rewrite it, surface it under Substitutions,
and carry on — a build ships every window, and a window spent waiting for a clarification ships nothing.
The rewrite is yours to propose; it is not yours to hide.

**Taste words are the owner's to define.** If a requirement contains one — nice, beautiful, pretty, feels,
looks right, Japanese-feeling, atmospheric, or any judgement about how something reads — mark its
Substitutions line `(taste: the owner rules)` and add `- taste rulings owed: N` to Predicted numbers, N being
how many such lines the unit carries. Your rewrite of a taste word is a stand-in until he rules on it;
what you built to the stand-in is not what he asked for until he says so.

```
## Substitutions
- "it should look nice" → "WHEN the page loads THE header SHALL use the brand colour on every screen" (taste: the owner rules)
- "no new tooling" → "WHEN the unit lands THE repository SHALL gain 0 lines of tooling"
```

Reread the spec once: every acceptance line must name a check that exists, and every Substitutions line must have a `→`. An acceptance line bound to no check is a hollow gate, and a Substitutions line with no `→` has lost the original it was meant to preserve. A unit with no substitutions at all is fine — it means the requirements arrived measurable.

## 2. Greybox, then measure

Build the smallest version that makes the checks runnable. Run the project's verification (the full suite once, log to a file; mid-task only the tests for the changed files). Read the named checks, not the total.

⚠ **Silent-failure step one:** a check must prove it ran. A vitest `it.skipIf` or a filter that matches no file prints green on a check that never ran: read the passed and skipped counts, not the exit code.

## 3. Capture with a fingerprint

Take captures with the project's capture tool. Every frame you post carries byte size, md5 and the commit it was captured at. A frame without a commit has no provenance and the owner has ruled against a stale one before.

⚠ **Look calls go to the owner:** show him the frames in the session that needs the answer, and ask there. Never post them elsewhere or tell him to answer elsewhere: nothing reads replies outside the session.

## 4. Review, then post

Have a fresh reviewer open every frame (right subject, nothing on top, no blank area); it returns `reject` with a measured reason, or `pass-to-owner` with one `pm-decision: <keep|change to X> because <reason>` line per taste item: the PM's first pass. Verdicts go into `.kit/runs/<run>/looks/<unit>.md`. Fix rejects. Before sending, open each frame yourself once and confirm the same three things; a frame nobody opened does not go to the owner. Show him the frames with their fingerprints and the PM decisions in the caption; his answer is the final call, never the reviewer's. When he answers, record each taste item (what, the PM's pick, his pick, his reason) as a brain page (the brain skill).

## 5. Report

Predicted versus measured for every line under Predicted numbers, in the unit file and in a report file in `.kit/runs/<run>/` — **one
row per line, in this table, whether the unit landed or not**. It reports numbers you have already
measured; a run blocked at review owes it exactly as much as a run that shipped.

| Predicted | Measured | Delta |
|---|---|---|
| checks: 845 → 846 | 6 checks | −840 |
| new tooling: +0 lines | +0 lines | 0 |

Write each measured value back into the unit file beside its prediction, as `measured: <number>`.
`measured` must be a number, optionally followed by a unit (`ms`, `%`, `lines`, `tok`, `m`, ...) — a
placeholder like `measured: pending` is refused the same as a missing one. A finished unit — every acceptance box ticked — with a prediction that has no numeric measured value beside it is not done, so a unit cannot close on a number nobody read.

Disagreement is a defect: record it as a brain page (the brain skill). The row above is one — a unit predicting 846 checks against a result file holding 6 is not a near miss, it is a prediction made about a different thing. Report every mismatch; never absorb it silently.

**Taste rulings are an open ask, not a gate.** A `taste rulings owed: N` prediction is numeric like any other, and a nonzero count does not block the unit; but report "open asks to the owner: N taste ruling(s) owed on this unit" in the hand-off, so carrying them forward unresolved stays visible.
