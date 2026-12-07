# work-kit

One method for taking an authorized request to a verified outcome, the same in Claude Code, Codex and Yunagi Hours:
define done, derive only the work that serves it, let checks (not agents) decide what is finished, and keep the state
in the repository so any session, or no session, can carry it on.

Before installing at work, check your employer's rules on third-party plugins.

## Start

```
git clone https://github.com/iansomintac/work-kit.git ~/work-kit
node ~/work-kit/install/install.mjs --claude      # Claude Code, every project on this computer
node ~/work-kit/install/install.mjs --codex       # Codex, the same
node ~/work-kit/install/install.mjs --project . --ci   # a repository: AGENTS.md block, CLAUDE.md import, CI gate
```

`--dry-run` shows what would be written. Re-running is safe. Upgrading from 0.1: `docs/migration.md`.

## Use

Simple change: nothing to set up; make it, run the check that proves it, report the command and result.

Bigger:

```
wk new login-limit --intent "limit failed logins to 5 per minute and tell the user" [--tier complex]
# write asks, requirements (with acceptance checks) and traced tasks in .work/login-limit.json (the `work` skill)
wk validate          # every ask covered, every requirement testable and covered, every task justified
wk next              # what to do now: start T1, verify, reconcile, ask the owner ...
wk run --agent codex # or claude, or any command: one fresh agent per step until done or the owner is needed
wk run --shadow      # watch only: what would run, which acceptance checks are unmet; changes nothing
wk run --parallel 3  # independent tasks at once, each in its own git worktree
wk check --rerun     # in CI: state must be backed by evidence and still pass
```

## What is in it

- `AGENTS.md`: the method (the one copy; Claude Code imports it, Codex reads it).
- `skills/`: `work` (the method in full), test-driven-development, systematic-debugging,
  verification-before-completion, brainstorming. Agent Skills format; both tools load them from this one plugin.
- `agents/`: implementer, reviewer, research.
- `bin/wk`, `lib/`: the contract (`work.mjs`), the continuation loop (`driver.mjs`), push safety.
- `hooks/hooks.json`: three hooks - session start shows status, stop continues unfinished work, push safety.
- `schemas/`, `contracts/`: the state file's JSON Schema and TypeScript types, for other tools such as Yunagi Hours.
- `docs/`: `design.md` (contracts), `assessment.md` (what changed and why, with evidence), `inventory.md`,
  `yunagi-integration.md`, `migration.md`, `evidence/` (acceptance results).
- `extras/brain/`: the 0.1 note-keeping brain, opt-in.

Node 20+, no dependencies. Tests: `npm test` (contract, the three drivers, unattended-run safety); with the Claude Code and Codex CLIs installed, `npm run conformance`
also checks installation and discovery on both (no model calls); `npm run mutation` proves the tests can fail.
`test/live.mjs` is the live pilot (`docs/pilot.md`): six small cases against real Claude Code and Codex. `--tool dry`
proves its graders with no model; a real tool costs money, so it needs `WK_LIVE=1` and `--ceiling <usd>`.
