## New

- A loop can have a cost limit and a limit on model requests. With `cn serve`, send `loopBudget: { maxCostUsd, maxTurns }`; the loop stops when either is reached and says which one and by how much. Cost is counted at list price, and a loop whose model has no price stops instead of running past its cost limit. The loop's limits line and usage figures include both. The buttons for them in the IDE are not added yet.
