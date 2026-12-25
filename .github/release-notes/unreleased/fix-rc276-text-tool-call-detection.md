## Fixes

- A final answer that shows or quotes tool-call markup and goes on in prose no longer fails a headless run with exit 5 or marks the reply as a call that did not run.
- A call written as text and followed by an end-of-turn token such as `<|im_end|>` now fails the run and marks the reply, and a call whose arguments quote `<function=` is noticed again.
- The message for a run that ends on a call written as text now speaks only of that last call, since earlier tools may have run.
