## New

- When a loop stops on its own limit in the IDE, it stops before the next model request instead of after the current item, and the loop report names the limit, how much was used and the maximum.

## Behaviour changes

- `cn -p --max-budget-usd` now estimates the next request with the cache discount the previous request actually got, so a run with a warm cache is no longer refused for a cost it would not have. The first request and the one after a compaction are still estimated at the full input price.
