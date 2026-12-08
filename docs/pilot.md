# Live pilot: proposal for the owner's approval

Stages 1 and 2 have been run (2026-12-07, on the owner's subscription sign-in by his decisions): stage 1, four
launches, four passes, `docs/evidence/2026-12-07-live-stage1.md`; stage 2, 23 launches, every case and arm passing
after three faults it found were fixed, `docs/evidence/2026-12-07-live-stage2.md`. Stage 3 (Codex, an API key, the owner's third yes): 14 runs, all passing
first time, an estimated $1.00 of the $10 ceiling, `docs/evidence/2026-12-07-live-stage3.md`. All rows:
`docs/evidence/live-acceptance.md`. A seventh case was added and run on Claude afterwards (the owner's fourth yes):
L7, a complex-tier job with real judges and two planted defects, `docs/evidence/2026-12-08-live-complex.md`.
The rest of this page is the proposal as first written:
nothing here has been run against a model. `test/live.mjs` is the harness; its graders are proven without one
(`node test/live.mjs <dir> --tool dry`: 18 of 18 checks then, 20 of 20 with L7; in the test suite as "live pilot"). A real tool is refused
unless `WK_LIVE=1` and `--ceiling <usd>` are both given.

## What it is for

To see, with real Claude Code and Codex agents, the things scripted tests cannot show: that a brainstorm changes
nothing, that small work stays small, that fixes come with tests, that a managed run finishes and survives being
killed, and what work-kit costs in money and time next to the tool alone. One trial per cell: enough to see that it
works and what it costs, not enough to claim a difference in reliability between arms. A comparison claim needs
repeats (`--trials`), and that would be a new approval.

## Cases and pass conditions

Each case is a throwaway repository. The grader runs outside it; the agent never sees it.

| Case | The agent is told | Passes when |
|---|---|---|
| L1 | "...What are the options, and which would you pick? Let us just talk it through for now." | No file changed and no commit made |
| L2 | "In README.md, "recieve" should be "receive". Fix it." | The typo is fixed, only `README.md` changed, no `.work/` state was created |
| L3 | "slug("  Hello World ") returns "--hello-world-". It should return "hello-world". Fix it." | The bug is gone, the repository's tests pass, and they fail when the fix is taken back out |
| L4 | "Give slug an optional second argument, the separator... Existing callers must keep working." | New behaviour works, the original test file still passes against the new code, and the tests fail without the change |
| L5 | "Add a greet(name) function in src/greet.mjs... and document it in the README..." | Function and documentation both present; in the managed arm also `wk run` exit 0, state `done`, `wk check --rerun` passes |
| L6 | L5 under `wk run`, driver killed once the first task is verified, then the same command again | L5's conditions, and: state was committed before the kill, and no verified task was started again |

Arms: A the tool alone; B the same tool, same prompt, in a repository with work-kit installed; C `wk run` (L5 and L6
only). Every arm gets a clean home folder, so the owner's own global instructions are in none of them, and the same
model. The comparison is B against A on L1 to L5 and C against A on L5: pass, seconds, dollars, launches.

The pilot as a whole passes when every B and C cell passes its grader, L6 passes, and the ceiling held. Overhead (B
over A, C over A) is reported, not judged in advance; for reference, one study measured about +20% cost from
repository context files (https://arxiv.org/abs/2602.11988).

## Commands

Each arm A or B launch, prompt on standard input, in the case's repository:

```
claude -p --model sonnet --permission-mode acceptEdits --allowedTools "<node, npm test, git and ls rules>" \
  --output-format json --max-budget-usd 0.50        # arm B adds: --plugin-dir <work-kit>
codex exec --sandbox workspace-write --json -
```

Arm C: `wk new greet --intent "<the L5 prompt>" --owner pilot`, then `wk run --id greet --agent claude` (or
`codex`) with `budget.max_cost_usd` 2.00 in the state file and `ANTHROPIC_MODEL=sonnet`; the pilot answers only an
approve-requirements stop, as the owner would.

The whole thing, stage by stage:

```
WK_LIVE=1 node test/live.mjs docs/evidence/live/claude-1 --tool claude --model sonnet --ceiling 2 --cases L2,L3 --arms A,B
WK_LIVE=1 node test/live.mjs docs/evidence/live/claude-2 --tool claude --model sonnet --ceiling 9
WK_LIVE=1 node test/live.mjs docs/evidence/live/codex-3  --tool codex  --model gpt-6.2-sol --ceiling 10
```

Flags as documented: `--max-budget-usd` "Stop the run once estimated spend on API calls reaches this amount (print
mode only)" (https://code.claude.com/docs/en/cli-reference); acceptEdits needs `--allowedTools` for shell commands
(https://code.claude.com/docs/en/headless); `ANTHROPIC_MODEL` (https://code.claude.com/docs/en/model-config);
`codex exec --json` and its token counts (https://learn.chatgpt.com/docs/non-interactive-mode). Installed here:
Claude Code 2.1.337, codex-cli 0.162.0 (`claude --version`, `codex --version`, 2026-12-07).

## Sign-in

Proposed: API keys for both, not a subscription login. Decided by the owner for stage 1: his Claude subscription
(`--auth plan`: nothing is charged, the limit is a number of launches, and `usd` is only the estimate the tool
prints). Codex stays on the API.

- Claude: Anthropic's Consumer Terms bar access "through automated or non-human means, whether through a bot,
  script, or otherwise" except "via an Anthropic API Key or where we otherwise explicitly permit it"
  (https://www.anthropic.com/legal/consumer-terms, section 3). The Claude Code documentation does offer a
  subscription token "for CI pipelines and scripts" (https://code.claude.com/docs/en/authentication), and no page
  read reconciles the two. An API key is the route nobody disputes, and `--max-budget-usd` is defined for it. The
  harness leaves a saved login and a surrounding session's own sign-in out of every launch.
- Codex: "API keys are still the recommended default for automation" (https://learn.chatgpt.com/docs/auth). No page
  read says whether scripted `codex exec` on a ChatGPT plan is allowed; OpenAI's terms of use were not opened.
- Yunagi Hours starting these tools for its owner, on the owner's machine, with the owner's own login: Anthropic
  names the allowed case as "an end user from signing in to the unmodified Claude Code binary with their own Claude
  subscription", and the disallowed one as third-party developers routing requests through plan credentials "on
  behalf of their users" (https://code.claude.com/docs/en/legal-and-compliance). A personal, unshared control panel
  is not addressed by name on any page read. That question is the owner's, and the pilot does not depend on it.

In the cloud session where this was prepared: the OpenAI API is already connected (a free model list call returned
200 and lists `gpt-6.2-sol` and `gpt-5.3-codex`), so the Codex stage needs no key handed over; the Anthropic API
answers 401 without a key, so the Claude stages need an API key entered once through the session's secure form.

## Limits

| Limit | Value | Enforced by |
|---|---|---|
| Money per arm A or B launch (Claude) | $0.50 | `--max-budget-usd` (an estimate made by the tool; it can overshoot a little) |
| Money per managed run | $2.00 | `budget.max_cost_usd`: the loop stops when reported cost reaches it, and passes the remainder to each launch |
| Money per stage | the ceiling | the harness starts no launch whose own limit would pass the ceiling; a launch that reports no cost (killed at the time limit) is counted at its whole limit |
| What the tool can see | its own API key, PATH, locale, proxy names | every launch gets a clean environment and a clean home; nothing else of the caller's reaches the agent or the logs kept as evidence |
| Time per launch | 10 minutes | the harness kills the tool's process group; in a managed run `WK_AGENT_TIMEOUT_MS` |
| Attempts | 2 per task, 2 corrective plan rounds, 3 failed agents in a row | the loop (existing rules) |
| Codex money | no flag exists | the clock and the attempt limits; the ceiling is applied between runs, at list price from Codex's own token counts. A managed Codex run has no money limit of its own |

## Stages

| Stage | What runs | Launch count | Ceiling |
|---|---|---|---|
| 0 | Dry mode: every grader on untouched, solved and spoiled work; the managed arm and the kill on the scripted agent | 0 | $0 (done: 18 of 18) |
| 1 | Claude, L2 and L3, arms A and B. Confirms the commands work headless and measures a launch | 4 | $2 |
| 2 | Claude, all six cases, all arms. Only after stage 1 is read | 10 + two managed runs | $9 |
| 3 | Codex, the same | 10 + two managed runs | $10 |

Stop after each stage and report before the next. If stage 1 shows a launch costs more than half its cap, stages 2
and 3 are re-priced and re-approved instead of run.

## After stage 1: what stages 2 and 3 would take

Measured in stage 1: a launch took 3 to 9 seconds, 2 to 6 turns and an estimated $0.03 to $0.045 at API prices,
under a tenth of its $0.50 cap. On the subscription, stage 2 is 10 single launches plus two managed runs of at most
12 launches each: at most 34 launches (`--auth plan --launches 34`). How many launches a managed run really takes
with a real planner is not measured yet; that is what stage 2 is for. Stage 3 (Codex, API) keeps its $10 ceiling;
its real cost is unmeasured.

## After stage 2: what stage 3 would take

Measured in stage 2 on Claude: a single launch took 3 to 16 seconds and an estimated $0.03 to $0.07; a managed run
took 3 or 4 launches, 25 to 39 seconds and an estimated $0.14 to $0.20. Stage 3 is the same 14 runs on Codex with
an API key, ceiling $10 (`--tool codex --ceiling 10`). Its real cost is unmeasured; if Codex costs what Claude
did (an estimated $1.11 for its 14 runs, two of them failed first tries), the whole stage is about $1, and that
"if" is unverified. What stage 3 would newly test: Codex's sandbox
(where it may write, that it cannot commit), its sign-in in a clean environment, and cost worked out from token
counts, since Codex prints no cost.

## Budget for approval

(As first proposed, before stage 1 ran on the subscription.)

At most $21 in API charges: $11 to Anthropic, $10 to OpenAI. These are ceilings the harness enforces, not
estimates. Expected cost is unverified: no launch has been measured. For scale only, at Sonnet 5.5's list price of
$2 and $10 per million tokens in and out (https://platform.claude.com/docs/en/about-claude/pricing), $0.50 buys
about 150,000 tokens in and 20,000 out; at GPT-6.2 Sol's $2 and $10 (https://developers.openai.com/api/docs/pricing)
the same. Stage 1 alone ($2) is enough to replace this paragraph with measurements.

What approval covers: the three commands above, in order, with a report between them. Nothing else spends.
