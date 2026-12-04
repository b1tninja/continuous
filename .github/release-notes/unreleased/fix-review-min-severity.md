## New

- `cn review --min-severity high` asks the reviewer to report and fix only high-severity findings. It adds a rule to the review prompt, so it is an instruction to the model and not a filter on its answer. Any other value is refused before the review starts.
