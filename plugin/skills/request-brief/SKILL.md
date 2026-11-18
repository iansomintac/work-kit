---
name: request-brief
description: "Use before research, before an overnight or unattended run, and before handing work to another agent or tool (a subagent or another tool). Turns the owner's request into a five-line brief from his words and the brain, and runs research first when the request is one of the research-first cases."
---


# Request brief

The owner should not have to ask for research, or spell out what a good result is, when his words, the brain or the repo already say it.

Skip it for quick asks: one command, a lookup, a merge he named.

## Steps

1. **Read the brain first.** `BRAIN_ROOT="${CLAUDE_PLUGIN_DATA}/brain" node "${CLAUDE_PLUGIN_ROOT}/bin/brain.mjs" query <words> --project <name>`, then the same with `--project shared`; `show` each page that matches (the brain skill has the commands). The owner's rulings bind the brief. Research only what the brain leaves open. Then read the project's research notes and decision log for what the brain does not hold yet.
2. **Write the brief**, one line each:
   - GOAL: the decision or result it feeds. Quote the owner where he said it; never swap his ask for a different one.
   - KNOWN: the brain pages and earlier research it builds on, or "nothing found".
   - LIMITS: money (subscriptions, no API spend without his yes), where it runs (cloud or his own machine), data care, and what stays his call.
   - GOOD MEANS: how the result is judged (the same tests and review gate, his look call, a measured number).
   - OUTPUT: what comes back, how long, and where it is saved.
3. **Research first** when any of these holds, whether or not the owner asked:
   - it spends money, picks a plan or brings in a new tool;
   - it is something the owner will see or touch, before it is built;
   - the owner has just rejected a look call;
   - it asks how others do something;
   - a cheap search or test could change the recommendation.

   The researcher gets the brief. Every source is tagged fetched, snippet or opinion. The note goes in the project's `docs/research/YYYY-MM-DD-<topic>.md` and names the brain pages it builds on.
4. **Ask the owner only when** GOAL or GOOD MEANS cannot be filled from his words, the brain or the repo, or a guess would spend money or be hard to undo. A helper asks the lead, never the owner; only the lead asks the owner, in plain everyday words with a recommendation and its cost. Unattended runs never use AskUserQuestion. Otherwise go ahead.
5. **Save the brief with the work**: at the top of the research note, the plan, the run prompt, or the issue or prompt handed to another tool, so the owner can check what was understood.

## Handing work to another tool

Another tool does not read the brain or CLAUDE.md. The prompt or issue handed to it carries GOAL, LIMITS and GOOD MEANS in full, plus the exact check command that decides done.

## After

A research result that settles a fact becomes a `research` page in the brain (brain skill), so the next request finds it in step 1.
