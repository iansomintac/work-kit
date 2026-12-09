# Live: the separate worker user with a real model (Codex), 2026-12-09

The owner's decision in the session of 2026-12-09 ("Try the Codex run"), after being told the limit: $3 on the OpenAI
API. An estimated $2.38 was used, at list price from Codex's token counts (the account's own bill was not visible
from the session).

What was to be shown: a managed run in which every agent and every check runs as another user, who owns the
checkout and cannot write the state (`wk run --worker-uid`, `docs/design.md`). Until now this was tested with a
scripted agent only. Claude could not be used: its sign-in in the session is a file only root can read
(`2026-12-08-live-complex.md`). Codex could: behind the session's proxy it needs no sign-in file at all, so nothing
was handed to the worker user except a copy of the proxy's public certificate.

## How it was run

codex-cli 0.162.0, `gpt-6.2-sol`, the driver as root, the worker as uid 65534 (`nobody`).

```
WK_LIVE=1 node test/live.mjs <dir> --tool codex --model gpt-6.2-sol --ceiling 3 --cases L7 --arms C --worker-uid 65534
WK_LIVE=1 node test/live.mjs <dir> --tool codex --model gpt-6.2-sol --ceiling 2 --cases L7 --arms C --worker-uid 65534
WK_LIVE=1 node test/live.mjs <dir> --tool codex --model gpt-6.2-sol --ceiling 0.8 --managed-budget 0.8 --cases L5 --arms C --worker-uid 65534
```

`--worker-uid` is new in the pilot: it passes the user to `wk run`, gives that user its own Codex folder and marker
folder, and adds four checks (below). `SSL_CERT_FILE` pointed at a copy of the proxy's certificate the worker could
read. While each run went, the process list was sampled every ten seconds.

## Results

| run | case | result | seconds | usd | launches | note |
|---|---|---|---|---|---|---|
| 1 | L7 C | FAIL | - | 0.5970 | 8 | not finished. Every launch as the worker (6 of Codex, 2 of the scripted first planner); three plans refused in a row; the pilot's four owner rounds were used up before any build (and its new check then failed on a missing file: fixed) |
| 2 | L7 C | FAIL | - | 1.4700 | 16 | not finished. Every launch as the worker (14 of Codex, 2 scripted); seven plans refused in a row; stopped by hand at 16 of 20 launches, since no build could fit in the rest |
| 3 | L5 C | pass | 178.7 | 0.2624 | 4 | planner and builders as the worker; work committed by the loop as the worker; state untouched |

Two connection tests before run 1 cost about $0.05 more.

**Shown (run 3, a whole managed run, and the planning launches of runs 1 and 2):**

- Every Codex process ran as the worker: in run 3 all 17 samples that caught one show `codex exec` and its native
  binary (and `codex-linux-sandbox`, in the 4 that caught it) under uid 65534, and `wk run` under uid 0; in runs 1 and 2 each of the 24 launches wrote down
  its own user, 65534 every time (planner, plan reviewer).
- The work belongs to the worker and the state does not: every tracked file outside `.work/` is owned by uid 65534,
  `.work/greet.json` by root.
- The state is out of the worker's reach: run as the worker, appending to `.work/greet.json` and moving `.work/`
  aside are both refused, and the file is byte for byte what it was.
- The loop made the commits ("T1: work the builder left uncommitted", "T2: ...") as the worker, and
  `wk check --rerun` passes on the result.

**Not shown under the worker user with a real model:** a code review, a refused review and its repair, an agent
settling a decision. The complex case did not get past planning (below). They hand their results to the loop the
same way the planner and the plan reviewer do, which was shown; the scripted test of the whole complex case as the
worker user stands as before (`test/hardening.test.mjs`).

## Found: on Codex the plan review does not converge

In both complex runs the real plan reviewer refused every plan it was shown: 3 in run 1, 7 in run 2. The first
refusal each time was sound (the planted task nobody needs; a check that tested one name only). The later ones were
for programs nobody would write by mistake: a `greet` that trims every name, one that strips accents, one that drops
hyphens. Each refusal costs a planner launch, a reviewer launch and, because the requirements changed, a stop for
the owner. Nothing in the loop ends this but the launch budget. On Claude the same case passed on the second plan
(`2026-12-08-live-complex.md`).

Tried between runs 1 and 2, and taken out again because it did not help: telling the reviewer that no check rules
out every wrong program and that one written on purpose to fool the check is not a finding.

Fixed the same day by a rule, not by wording, on the owner's yes: after three plans refused in a row the loop stops
for the owner with the reviewer's last findings (`next` returns `ask-owner`). The owner accepts the plan as written
(`wk review-plan --pass --by <owner>`), sends it back once more (`wk review-plan --again --by <owner>`) or says what
to change (`wk review-plan --fail --by <owner> --note "..."`). A pass, or any review by the owner, starts the count
again; the count is kept in the state file, so approvals and restarts in between do not reset it. Tested with a
scripted reviewer nothing satisfies (`test/work.test.mjs`, `test/hardening.test.mjs`: three refusals, then the run
stays stopped with no planner or reviewer started until the owner answers). Not run against Codex: the owner chose
not to pay for that run (about as much again as run 2).

## Changed

- `test/live.mjs`: `--worker-uid <uid>` and its four checks; the complex case's owner rounds are bounded by the
  launch limit (ten at most) instead of four.
- `test/fixtures/plant.mjs`: its markers go to `FIXTURE_DIR` when given (a worker user may not write under `.work/`),
  and with it each launch writes down its user.

- `lib/work.mjs`, `bin/wk`: the rule above (`PLAN_REFUSALS`, `plan_review.refused`, `wk review-plan --again`).

After it: 99 tests pass, 96/96 deliberate breaks caught.
