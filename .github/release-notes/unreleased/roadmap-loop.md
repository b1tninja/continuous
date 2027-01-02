## New

- Loop settings in the IDE take a cost limit in US dollars and a limit on model requests, with live meters. The loop stops before its next request once either is reached. A cost limit is not offered for a model without a price.
- A loop warns when it has used 80% of its cost, request, token or time limit, in the IDE and in `cn`. For a cost or request limit the agent is told too, once in each to-do's run.
- The IDE's loop panel says how many questions were answered for you and how many of those took the first option.
- The loop panel lists every question answered for you with the rule that chose the answer. When a loop stops, high-stakes ones (access, irreversible, security, cost) are put up for review.

## Behaviour changes

- A to-do that reports its result on the request that reaches a loop's cost or request limit keeps that result. If it finished the plan, the loop ends as done.
- In `cn serve`, `--max-budget-usd` counts the spend of a loop's parallel items and stops them at the cap.

## Fixes

- A stalled model stream is named as a stall in a parallel Loop item's report and in the conversation of `cn serve`. The stalled request is not retried.
- In `cn serve`, the cost and request limits of a loop started before the session's first model request are now enforced.
- Plan decisions answered for you record which rule chose the answer, in the loop's record and in the IDE's audit trail. The agent's own pick is now told apart from a recommended option.
- A cost limit on a `cn` loop now works with parallel items. Before, their usage had no price and stopped the loop.
- `--max-budget-usd` no longer counts spend restored by `--resume`, and it checks the first request of `cn serve` and of a forked session.
- Answers given to questions in a parallel `cn` item are recorded with the option the item was given.
