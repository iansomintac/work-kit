# work-kit

A working method for Claude Code: plan the work, hand each step to a helper, have a separate checker decide when it is done, and keep hygiene hooks around it.

Before installing at work, check your employer's rules on third-party Claude Code plugins.

## Start

```
git clone https://github.com/iansomintac/work-kit.git ~/work-kit
claude plugin marketplace add ~/work-kit && claude plugin install work-kit@work-kit --scope user
node ~/work-kit/setup/setup.mjs
```

## What the kit holds

- 13 skills (planning, spec writing, test-first building, debugging, verification, running a plan with helpers, a note-keeping brain).
- 5 agents (checker, implementer, plan-writer, final-reviewer, research).
- 14 hooks (scripts, registered on 7 events) that keep helper replies short, nudge toward delegating, check commits and skill files, ask at each commit whether the task has ended, keep a run's progress log written only through run-log, cap parallel workers, gate agent models, and keep the progress state across a compaction.

## Where state goes

- Per project: `.kit/` (progress, step, runs, resume). It is added to that project's `.git/info/exclude`, so it never reaches a commit.
- The brain: the plugin data folder, outside every project. Work repositories do not feed it: set `BRAIN_HOME_OWNER` (for example in the `env` block of `~/.claude/settings.json`) to your own GitHub account, and the brain refuses writes in any repository with a remote owned by someone else. Unset, that guard is off.

## Defaults to edit

`setup/setup.mjs` writes two things into your `~/.claude/`. Read both and change what does not suit you.

- A work-kit block in `~/.claude/CLAUDE.md` (source: `setup/CLAUDE.md`). Setup keeps only that block, between its markers, and leaves the rest of the file alone.
- Two env values in `~/.claude/settings.json` (source: `setup/settings-defaults.json`): `CLAUDE_AUTOCOMPACT_PCT_OVERRIDE` is 40 and `CLAUDE_STOP_AT_TOKENS` is 400000. Both are tuned for a context window of about 1M tokens; the first is a percentage of the window (compaction starts at 40% full), so only the second needs lowering for a smaller window. The worker-cap hook asks for `isolation: "worktree"` on implementers; it lets them through when the project folder is not a git repository.

## Left out in phase 1

- The look-ahead step and the ledger-add step.
- Three skills under non-commercial licenses.
- The gates that only make sense in a cloud session.
- The source repository's rule about installing packages.
