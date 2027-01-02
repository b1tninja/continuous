## Behaviour changes

- The codebase index no longer needs an embed model. With `@codebase`, `@folder` or `@code` configured and no embed model selected, keyword search and code snippets are indexed, and `@codebase` and `@folder` return more keyword matches. Embeddings are still built only with an embed model.
- Configuring `@repo-map` with signatures, or turning on experimental tools, now builds the local index those features read.
- The indexing status in Settings says how many files over 5 MB were skipped.

## Fixes

- With `@codebase` configured, the keyword index could be built before the code chunks it reads, which caused indexing warnings and left new or edited files out of keyword search.
- `@folder` searches inside the chosen folder from the start, so matches elsewhere no longer crowd out the ones in it.
- The repository map shows only the signatures of the current branch.
- Codebase search still finds results when the editor is slow to report the current git branch.
- Files changed while indexing was paused or already running are indexed afterwards.
- `@code` lists the functions and classes of the current branch after switching branches. Before, some went missing and others came from an earlier version of the file.
- Indexing large codebases does less repeated work looking up files it has already indexed.
- The indexing status shows the actual error or warning when no embed model is selected.
