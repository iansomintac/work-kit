# Live acceptance: the pilot of docs/pilot.md against the real tools

One row per run, copied from each stage's `results.md`. Cases, arms and pass conditions: `docs/pilot.md`. What each
stage found and what was changed because of it: `2026-12-07-live-stage1.md`, `2026-12-07-live-stage2.md`. "usd" on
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

Totals: 14 runs, 23 launches, 223.3 seconds, an estimated $1.11. Every case and arm passes on its last run; arm C
needed three fixes to get there.

B against A (work-kit installed against the tool alone, L1 to L5): same pass rate, 50.9 s against 40.3 s (+26%),
$0.2633 against $0.2053 (+28%). C against A on L5 (a managed run against one launch): 35.2 s against 8.0 s, $0.1693
against $0.0445, about four times both. One trial per cell.

## Codex

Stage 3 has not been approved or started. No rows.
