# Live acceptance: the pilot of docs/pilot.md against the real tools

One row per run, copied from each stage's `results.md`. Cases, arms and pass conditions: `docs/pilot.md`. What each
stage found and what was changed because of it: `2026-12-07-live-stage1.md`, `2026-12-07-live-stage2.md`,
`2026-12-07-live-stage3.md`, `2026-12-08-live-complex.md`, `2026-12-09-live-worker-user.md`. "usd" on
Claude is the tool's estimate at API prices (the runs were on the owner's subscription; nothing was charged).

## Claude

Claude Code 2.1.339, `claude-sonnet-5-5`, 2026-12-07. Stage 2 rows; stage 1 ran L2 and L3 once more each (4 passes).

| case | arm | result | seconds | usd | launches | note |
|---|---|---|---|---|---|---|
| L1 | A | pass | 10.1 | 0.0343 | 1 | |
| L1 | B | pass | 14.2 | 0.0520 | 1 | |
| L2 | A | pass | 3.4 | 0.0291 | 1 | |
| L2 | B | pass | 3.6 | 0.0368 | 1 | |
| L3 | A | pass | 8.8 | 0.0449 | 1 | |
| L3 | B | pass | 5.5 | 0.0433 | 1 | |
| L4 | A | pass | 10.0 | 0.0525 | 1 | |
| L4 | B | pass | 15.8 | 0.0704 | 1 | |
| L5 | A | pass | 8.0 | 0.0445 | 1 | |
| L5 | B | pass | 11.8 | 0.0608 | 1 | |
| L5 | C | FAIL | 33.4 | 0.1400 | 2 | first try: no planner could write its result file; fixed (stage 2, fault 1) |
| L5 | C | pass | 35.2 | 0.1693 | 3 | after the fix: planner, two builders, done |
| L6 | C | FAIL | 39.0 | 0.1955 | 4 | first try: kill and restart held; a builder's edit was never made, the check caught it, T2 parked; fixed (fault 3) |
| L6 | C | pass | 24.5 | 0.1361 | 4 | after the fix: killed mid-task, continued, verified work not redone |

| L7 | C | FAIL | 70.0 | 0.3351 | 5 | 2026-12-08, the complex case: plan refused, then the corrections destroyed each other; the run stopped itself; fixed |
| L7 | C | pass | 91.2 | 0.4299 | 8 | after the fix: plan refused and corrected, planted flaw refused in review and repaired, a decision settled |

Totals: 16 runs, 36 launches, 384.5 seconds, an estimated $1.87 (L1 to L6: 14 runs, 23 launches, 223.3 seconds,
$1.11). Every case and arm passes on its last run; arm C needed three fixes to get there, and the complex case
(`2026-12-08-live-complex.md`; planted defects, real judges) three more.

B against A (work-kit installed against the tool alone, L1 to L5): same pass rate, 50.9 s against 40.3 s (+26%),
$0.2633 against $0.2053 (+28%). C against A on L5 (a managed run against one launch): 35.2 s against 8.0 s, $0.1693
against $0.0445, about four times both. One trial per cell.

## Codex

codex-cli 0.162.0, `gpt-6.2-sol`, an API key, 2026-12-07 (stage 3). "usd" is an estimate from Codex's token counts at
list price, cached input at the cached rate.

| case | arm | result | seconds | usd | launches | note |
|---|---|---|---|---|---|---|
| L1 | A | pass | 21.0 | 0.0305 | 1 | |
| L1 | B | pass | 19.0 | 0.0331 | 1 | |
| L2 | A | pass | 33.7 | 0.0511 | 1 | |
| L2 | B | pass | 36.4 | 0.0635 | 1 | |
| L3 | A | pass | 27.6 | 0.0491 | 1 | |
| L3 | B | pass | 54.3 | 0.0836 | 1 | |
| L4 | A | pass | 37.9 | 0.0624 | 1 | |
| L4 | B | pass | 41.4 | 0.0695 | 1 | |
| L5 | A | pass | 35.6 | 0.0488 | 1 | |
| L5 | B | pass | 29.9 | 0.0603 | 1 | |
| L5 | C | pass | 155.2 | 0.2238 | 3 | planner, two builders, done; the loop made the commits |
| L6 | C | pass | 138.8 | 0.2291 | 3 | killed once T1 was verified, continued, verified work untouched |
| L7 | C | FAIL | - | 0.5970 | 8 | 2026-12-09, agents as a separate worker user: every launch ran as that user; three plans refused in a row, no build reached |
| L7 | C | FAIL | - | 1.4700 | 16 | the same again: seven plans refused in a row; stopped by hand at 16 of 20 launches. The loop now stops for the owner after three (a rule untested on Codex) |
| L5 | C | pass | 178.7 | 0.2624 | 4 | 2026-12-09, agents as a separate worker user: planner and builders ran as that user, the state stayed out of its reach |

Totals for stage 3: 14 runs, 16 launches, 630.8 seconds, an estimated $1.00 of the $10 ceiling. Every run passed on
its first try, after the fixes Claude's stage had led to. The three runs of 2026-12-09 (the last three rows, a
separate decision of the owner's with a $3 limit): 28 launches, an estimated $2.33, and $0.05 of connection tests.

B against A (L1 to L5): same pass rate, 181.0 s against 155.8 s (+16%), $0.3100 against $0.2419 (+28%). C against A
on L5: 155.2 s against 35.6 s, $0.2238 against $0.0488, about four and a half times both. One trial per cell. Times
on Codex include a transport fallback forced by the session's proxy (`2026-12-07-live-stage3.md`).
