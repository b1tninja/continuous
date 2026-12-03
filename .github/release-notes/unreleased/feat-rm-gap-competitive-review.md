## New

- A `.worktreeinclude` file in the repository root (gitignore syntax) names ignored files, such as `.env`, that a loop's new worktree gets a copy of. Only files git already ignores are copied, and nothing without the file changes.
- A guide to reviewing pull requests in CI with the terminal agent: two jobs, so the job that holds your model key cannot write to the pull request, with a required budget and forks skipped (CLI, Review pull requests in CI).

## Behaviour changes

- `cn review` now reads its instruction files (`.continue/agents/*.md`, `.continue/checks/*.md` and the `.continuous` folders) from the base branch instead of the working tree, so a pull request cannot change the policy that reviews it. `--agents-from-working-tree` restores the old behaviour.
