# Third-party skills

Copied on 2026-10-27. Licenses in `licenses/`. Modified 2026-12-07: brainstorming hands off to the `work` skill instead of
writing-plans; writing-plans, subagent-driven-development, write-spec, roadmap-update and sprint-planning were removed
(the `work` skill and `wk` replace the first three; the last two are product-management tools, not the development
method, and remain available from their source).

| Skills | Source | License |
|---|---|---|
| brainstorming, test-driven-development, verification-before-completion, systematic-debugging | github.com/obra/superpowers @ 2ce8aa1, (c) 2025 Jesse Vincent | MIT |

References inside them to `superpowers:<name>` mean the skill of that name in this folder.

## Ideas taken, no text copied

| Where | Idea | Source | License |
|---|---|---|---|
| the builder brief (`packet()`), `agents/implementer.md` | reuse before writing (needed at all, already in the codebase, standard library, installed dependency); say what was skipped | github.com/DietrichGebert/ponytail (`skills/ponytail/SKILL.md`) | MIT |
| `skills/work/SKILL.md` step 2 | a reader with no part in the conversation reviews the definition of done before the owner approves it | github.com/google/elephant-goldfish-model | Apache-2.0 |
| `lib/driver.mjs`, `lib/work.mjs` (locks, dispatch records, clean environment, worker user, shadow mode, parallel limit) | see `docs/design.md`, "Running unattended safely" | outcome-kit, Yunagi Hours branch `claude/code-workflow-simplify-igie0y` (same owner) | - |
