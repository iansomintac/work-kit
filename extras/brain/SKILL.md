---
name: brain
description: Read or write the second brain: after a decision, a ruling by the owner, a finished research check or a rule learned, and before planning a task or running a review. Not for chat or one-off notes.
---

# Brain


The brain is a folder of pages, one folder per project plus `shared/`, kept in a folder of your choice (`BRAIN_ROOT`). The CLI is `node <work-kit>/extras/brain/bin/brain.mjs <cmd>` with `BRAIN_ROOT` set to the brain folder. The brain is an optional extra, not part of the work-kit method: install this skill by copying `extras/brain/` into a skills folder if you want it. Below, `<BRAIN>` stands for that whole command.

## Commands

- `<BRAIN> add decision no-push --project p` creates a page to fill in. Types: decision, research, unresolved, objective. Any page may set `recheck_by` (date) and `superseded_by` (link). `--because <page>` says why and `--supersedes <page>` says what the new page replaces (an unknown page exits 2 and creates nothing); a decision, rule or research page added with neither prints a `link it:` line naming the nearest pages.
- `<BRAIN> check` validates every page and the caps. Run it before you finish.
- `<BRAIN> query <words> --project p` finds pages; each line ends with an id `show` accepts.
- `<BRAIN> show <page-id> --project p` prints a page's fields and its full text (id: `project/type/slug`, `type/slug` or a bare slug).
- `<BRAIN> why <id> --project p` shows what a page links to (not its text; use `show` for that).
- `<BRAIN> context <project>` prints the session briefing.
- `<BRAIN> gate "<task>" --project p` says whether the task is next on the roadmap.
- `<BRAIN> checklist <area> --project p` lists the rules and `caught_by` lines for an area.
- `<BRAIN> capture` lists what this session left unrecorded. At hand-off, run it, act on each line, then commit.
- `roadmap done` marks a roadmap step done.
- `distill`, `report`, `lint`, `usage` (same prefix) are upkeep; run them only when asked. `lint` lists overdue (`recheck_by`), superseded and orphaned pages, read-only.
- `park "<idea>" --quote "<the owner's words>" --source <src>` files a new idea as a parked objective card (`status: parked`, never counts toward the 3 active). At hand-off, new ideas go here, not into a new session; `capture` prints a `Parked ideas:` reminder.
- `objective status <slug> <active|parked|done|killed> [--project p] [--commit <sha>]` changes a card's status. Hard cap: 3 objectives active at once (`add objective <slug> --status active` is guarded the same way); a 4th is refused with a proposal to park the oldest. `done` needs a real `--commit <sha>`; never mark done on your own word.

Example: `<BRAIN> gate "add search to the settings page" --project my-project`

## When to run

- `brain gate` before planning a task, only where the project has a roadmap. Exit 4 means no roadmap: proceed.
- `brain checklist <area>` before a reviewer runs.

## When to write a page

- Write one `--project <name>` per project (the repository's name); `shared` holds what every project needs.
- The owner ruled: `decision` with `decided_by: owner` and his `quote` verbatim. No quote: set `decided_by: agent` and ask the owner.
- Research finished: `research` page with `source`, `confidence`, `recheck_by`.
- Search found nothing: `unresolved`.

## Writing style

- Answer first: no preamble, no recap.
- Short sentences.
- Keep negations and exact payloads verbatim: quotes, paths, numbers, commands.
- One fact per page.
- Stay within the cap `brain check` enforces.
- Run `brain check` before finishing.
