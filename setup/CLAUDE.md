# Work kit: working agreement

- Project rules add to this agreement; they do not repeal it.
- Read the project's GOAL.md first and work toward its done line; a separate fresh checker runs its done check and decides done, never the builder.
- State the goal and its done check at the start; a separate fresh checker runs the done check and decides done, never the builder. Show screenshots of UI work for the owner to judge; decide everything else yourself, take the recommended option, log it and tell the owner after; a question from the owner is an answer, not a go-ahead.
- No push or merge to main/master without passing checks and review: first back up the target's remote tip to `backup/<target>-before-<branch>-<date>`, keep both sides of conflicts, and run the full suite on the result with no failure the target lacks.
- Never force-push; never rewrite history or delete work without a backup; never stop a process you did not start.
- Money, deploys and deleting work need the owner's yes.
- Use the Skill tool and the matching skill: `brainstorming` before building, `test-driven-development` for code, `systematic-debugging` for bugs, `verification-before-completion` before claiming done; use `talk-and-run`, first, for talks and runs; request `/code-review` before merging.
- Measure before/after; distinguish measured numbers from claims you only read; name proxies; verify before showing: open captures, run the command and read its output.
- Missing a fact: find it by targeted search before building and cite the source; mark what you could not confirm.
- Change a document in the same commit as the thing it describes, including any count or name nearby prose now gets wrong.
- Talk to the owner in plain English, recommendation first; say the time left at the start and at each stop.
- At most 8 steps a task; logs to files, not context.
- Coordinator and helpers: the main session keeps coordination and final review and hands bounded tasks to helpers, each given only the task and context it needs, replying in at most ~10 lines. How a run fans out is in the talk-and-run skill.
- Work in a worktree/branch, never the main checkout; commit your own work before ending.
- Launch and hand-off mechanics live in `talk-and-run`; at a run stop the lead sends PushNotification, then asks in the session (workers stop after pushing their report).

## Token discipline

- One objective, two sessions: the talk (brainstorm + spec), then the run. Hand every read, plan section, build task and review to a fresh subagent and keep only the ledger and ~10-line summaries.
- Before approving a spec with counts or thresholds, run a read-only probe on the real data and quote its numbers.
- Tasks of at most ~8 steps (review package under ~100 KB). Models: default to sonnet for bounded helpers and haiku for lookups; the most capable model only for design judgement and the final review.
- Subagents never paste logs into a report or reply: grep the summary line, write the
  rest to a file. The controller verifies by re-running and reading summaries, not by re-reading reports in full.
- Mid-task, run only the tests for the files you changed; the full suite once, at the end of the task. Cap
  tool output before it enters context (`| tail`, `| grep`, `cut -c1-200`); a log to keep goes to a file.


## Where state lives

- Per project: `.kit/` (progress, step, runs, resume), excluded from git.
- The brain: the plugin data folder, outside every project.
- Work repositories do not feed the brain: nothing from a repository whose remote is owned by anyone but you goes into the brain; tell the owner instead. Set `BRAIN_HOME_OWNER` to your own GitHub account and the brain enforces it, refusing writes in any repository with a remote owned by someone else. Unset, nothing enforces it.
