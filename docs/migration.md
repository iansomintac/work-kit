# Migrating to work-kit 0.2

## From work-kit 0.1 (user install)

1. Pull the kit and run `node install/install.mjs --claude` (and `--codex` for Codex). The installer replaces the
   0.1 block (`<!-- work-kit start -->`) in `~/.claude/CLAUDE.md` in place; text outside it is kept. It re-adds the
   marketplace from this folder and reinstalls the plugin. `--dry-run` shows the writes first.
2. Two settings 0.1 added to `~/.claude/settings.json` are no longer used: `CLAUDE_STOP_AT_TOKENS` (the hand-off at
   a token line; continuation now comes from committed state) and `CLAUDE_AUTOCOMPACT_PCT_OVERRIDE`. The installer
   does not delete your settings; remove them if you want the defaults back.
3. Per-project `.kit/` folders: nothing reads them any more. A run in progress: finish it with 0.1, or start a 0.2
   initiative (`wk new`) and copy its remaining tasks in as requirements and traced tasks; then delete `.kit/` and its
   line in `.git/info/exclude`.
4. The brain: it moved to `extras/brain`. Your notes are untouched in the plugin data folder; to keep using it, copy
   `extras/brain` into a skills folder and set `BRAIN_ROOT` to that data folder.
5. Removed skills (writing-plans, subagent-driven-development, talk-and-run, build-a-unit, request-brief, write-spec,
   roadmap-update, sprint-planning): `work` covers the first six. The last two came from
   anthropics/knowledge-work-plugins; install them from there if you use them.

## An existing project

1. `node <work-kit>/install/install.mjs --project . --ci` adds the method block to `AGENTS.md`, makes an existing
   `CLAUDE.md` import it, and adds `.github/workflows/work-check.yml` (set `WORK_KIT_REPO`/`WORK_KIT_REF` variables
   and, for a private kit, a `WORK_KIT_TOKEN` secret). Review and commit the diff yourself.
2. Make `work-check` a required status check in branch protection, and add `/.work/ @<owner>` to
   `.github/CODEOWNERS` with code-owner review required. The first stops state that evidence does not back; the
   second makes any change to requirements, checks or pins visible to the owner. Neither is a hook.
3. Nothing else is needed until a request is bigger than one change; then `wk new`.

## Yunagi Hours

See `yunagi-integration.md` for the interface and the five adoption steps. What each step retires:

| Step | Retired in Yunagi |
|---|---|
| 2 | new run plans in `docs/superpowers/plans/` for work tracked in `.work/` |
| 4 | `tools/run-log.mjs`, `tools/pm/verdict.mjs`, `docs/pm/done-checks.json` + `tools/pm/done-check.mjs`, `tools/pm/session-stop.mjs` hand-off, the delegate/subagent nudge hooks |
| 5 | `tools/kit/`, `kit-src/` |

Each retirement is a separate PR that deletes only what the previous step made unused, with the full suite green.
