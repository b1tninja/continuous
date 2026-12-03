## New

- `cn review --min-severity high` reports and fixes only high-severity findings.

## Behaviour changes

- `cn review` reads each review instruction file from the base branch, so a pull request cannot change its own review rules. A review file the base branch does not have is skipped with a note. `--working-tree-instructions` reads the files from your working tree as before.
