# .work/<id>.json (schema work-kit/work@1)

The JSON Schema is `schemas/work.schema.json` in the work-kit repository; TypeScript types are `contracts/work.d.ts`.
You edit the definition fields; `wk` writes the state fields. CI rejects state that evidence does not back.

| Field | Who writes | Meaning |
|---|---|---|
| `schema`, `id`, `tier`, `owner`, `base` | `wk new` | identity; `base` is the commit the work started from (scope checks diff against it) |
| `intent` | `wk new` | the request, verbatim |
| `asks[]` `{id, text, covered_by[], excluded?}` | you | each part of the request and the requirements that cover it |
| `requirements[]` `{id, must, text, accept[], gap?}` | you | observable done; `gap: false` means already met (still reconciled) |
| `accept[]` `{id, run, expect?}` or `{id, human}` | you | an acceptance check |
| `tasks[]` `{id, title, traces[] or prereq_for[], why (always in complex work), depends[], verify, files?, detail?, review?, needs?}` | you | the derived work |
| `plan_review` `{by, at, pass, findings[], reviewed{}}`, `planner` | `wk review-plan`, the loop | complex work: the plan as an independent reader last saw it |
| `tasks[].state`, `attempts`, `builder`, `evidence[]`, `reviews[]`, `last_failure` | `wk` | todo, doing, review, awaiting, verified, failed, parked |
| `tasks[].red` | `wk start`, `wk run` | the task's check as it stood before any work: failing, with the commit (a check that already passes makes the task verified at once) |
| `tasks[].run`, `interrupted` | `wk run` | a builder in flight; how often a run was killed while building this task (parks at the attempt budget) |
| `approval` `{by, at, hash}` | `wk approve requirements` | void when asks or requirements change |
| `decisions[]` `{id, question, kind, choice, by, at, why}` | `wk decide` | owner-only kinds wait for the owner |
| `human_checks[]` | `wk approve <acceptance-id>` | the owner's look or taste approvals |
| `costs[]` | `wk cost`, `wk run` | spend and tokens, as reported (`wk run` records what the agent prints as `total_cost_usd`); unknown stays null, never 0 |
| `reconciliations[]` | `wk reconcile` | every must acceptance re-run; `ok` makes the initiative done |
| `budget`, `scope`, `authority`, `auto` | you (the owner sets limits) | limits; `scope.allow` globs a task may change, `scope.protect` globs no task may change (check scripts, the goal file); `auto: false` stops the Stop hook from continuing |
| `log[]` | `wk` | events with times |
| `status` | `wk` | active, done (only via a passing reconcile), abandoned |
