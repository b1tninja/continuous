# Local code search and indexing for coding agents, January 2027

Written 2027-01-01 for roadmap rows L0, L1 and L15. Every source below was read on 2027-01-01. Earlier design: `plans/codebase-index.md` and `plans/research/area-index-interop-later.md`.

## Question and scope

How do current coding agents find code in a repository, and what does that imply for the local index in `core/indexing/`? The note covers lexical and hybrid retrieval, filtering SQLite FTS5 results by folder, incremental and branch-aware indexes, and whether agents index ahead of time or search on demand.

The main readers of this index, `@codebase` and `@folder`, are marked deprecated in `docs/reference/deprecated-codebase.mdx`, and Settings labels indexing deprecated. So the changes made here are limited to small fixes for wrong, stale or needlessly slow results. Anything that redesigns retrieval is left for L3 and L4.

## Sources

| Key | Source                                                                                                                                                                                                                       | Published                  |
| --- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------- |
| S1  | [Claude Code: How Claude Code works](https://code.claude.com/docs/en/how-claude-code-works) and [Anthropic talk, Code w/ Claude](https://www.youtube.com/watch?v=gv0WHhKelSE)                                                | docs undated; talk 2025-05 |
| S2  | [Codex prompt](https://github.com/openai/codex/blob/main/codex-rs/core/gpt-5.2-codex_prompt.md), [tool handlers](https://github.com/openai/codex/tree/main/codex-rs/core/src/tools/handlers)                                 | `main`                     |
| S3  | [Gemini CLI tool names](https://github.com/google-gemini/gemini-cli/blob/main/packages/core/src/tools/tool-names.ts)                                                                                                         | `main`                     |
| S4  | [Zed agent grep tool](https://github.com/zed-industries/zed/blob/main/crates/agent/src/tools/grep_tool.rs)                                                                                                                   | `main`                     |
| S5  | [Cline: Why Cline doesn't index your codebase](https://cline.bot/blog/why-cline-doesnt-index-your-codebase-and-why-thats-a-good-thing)                                                                                       | 2025-05-27                 |
| S6  | [Cursor: Fast regex search](https://cursor.com/blog/fast-regex-search)                                                                                                                                                       | 2026-03-23                 |
| S7  | [Cursor staff on removing semantic indexing](https://forum.cursor.com/t/what-do-you-think-about-cursor-removing-the-codebase-indexing-settings/165899) and [current search docs](https://cursor.com/docs/agent/tools/search) | 2026-07; docs 2026-11-23   |
| S8  | [VS Code: How Copilot understands your workspace](https://code.visualstudio.com/docs/agents/reference/workspace-context) and [VS Code 1.114 notes](https://code.visualstudio.com/updates/v1_114)                             | 2026-12-15; 2026-04-01     |
| S9  | [Aider repo map source](https://github.com/Aider-AI/aider/blob/main/aider/repomap.py)                                                                                                                                        | `main`                     |
| S10 | [Embeddings vs. Grep, arXiv 2611.20455v2](https://arxiv.org/abs/2611.20455v2)                                                                                                                                                | 2026-12-31 (v1 2026-11-16) |
| S11 | [Agent Retrieval Bench, arXiv 2607.24882](https://arxiv.org/html/2607.24882)                                                                                                                                                 | 2026-07-27                 |
| S12 | [Deep Agentic Search for Repository-Level Code QA, arXiv 2608.01507](https://arxiv.org/abs/2608.01507)                                                                                                                       | 2026-08-02                 |
| S13 | [SQLite FTS5](https://www.sqlite.org/fts5.html)                                                                                                                                                                              | current docs               |
| S14 | [SQLite query planner overview](https://www.sqlite.org/optoverview.html)                                                                                                                                                     | current docs               |
| S15 | [SQLite ON CONFLICT](https://www.sqlite.org/lang_conflict.html) and [UPSERT](https://www.sqlite.org/lang_upsert.html)                                                                                                        | current docs               |
| S16 | [Zoekt design](https://github.com/sourcegraph/zoekt/blob/main/doc/design.md)                                                                                                                                                 | `main`                     |
| S17 | [Kubernetes client-go workqueue](https://github.com/kubernetes/client-go/blob/master/util/workqueue/queue.go)                                                                                                                | `master`                   |

## State of the art

### Index ahead of time, or search on demand

| Agent                   | Approach                                                                                                                                                | Source |
| ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| Claude Code             | Searches on demand with glob, regex search and file reads, plus language-server tools through plugins. Anthropic said in 2025 that it does no indexing. | S1     |
| Codex CLI               | The prompt tells the model to search with `rg`. The tool handlers include no code index.                                                                | S2     |
| Gemini CLI              | Grep, glob, list and read tools. No index-backed search tool in the tool list.                                                                          | S3     |
| Zed                     | Regex grep over the project, path search, and language-server navigation.                                                                               | S4     |
| Cline                   | No index, by stated policy. Staleness is one of its reasons.                                                                                            | S5     |
| Cursor (now Grok Build) | Dropped its semantic index in mid-2026. A local n-gram index speeds up grep, with plain ripgrep as fallback.                                            | S6, S7 |
| VS Code with Copilot    | Semantic index hosted by GitHub or Azure DevOps, used as one tool beside grep, file search and usages.                                                  | S8     |
| Aider                   | Computes a ranked map of symbols when needed and caches each file's tags by modification time.                                                          | S9     |

Most agents search on demand. The two that still index ahead of time do it differently from `@codebase`. Cursor's index accelerates exact search and returns the same kind of answer grep would (S6). Copilot keeps embeddings on the server, and in April 2026 it retired its small local, partly non-semantic indexes and made `#codebase` purely semantic, leaving text search to separate tools (S8).

### Lexical and hybrid retrieval

- On repository files, the abstract of S10 reports that none of 13 general or code encoders significantly beat whole-file BM25. With test files removed, most encoders lead. BM25 does better on whole files than on the small chunks encoders use (S10).
- Reciprocal rank fusion (k=60) of dense and BM25 rankings beat either alone on held-out repositories, 0.551 against 0.533 nDCG@10 for dense. The authors found no per-query router that beat always fusing (S10). Fusing embeddings with a structural repo map raised MRR from 0.23 to 0.27 (S11).
- The benchmarks disagree on how strong BM25 is. In S11, BM25 reaches Recall@20 of 0.45, against 0.63 for the repo map and 0.70 for the best encoder.
- For an agent that searches repeatedly, the retriever mattered little: grep, BM25, dense and a router landed within 0.04 exact match on 96 localization tasks (S10).
- For read-only questions, one study found semantic search ahead of grep through a subagent, 65.2% against 46.2% on 720 questions over 15 Python repositories, with three Gemini models and one Qwen model (S12). This cuts against the industry trend.
- A fixed cut-off on the raw retrieval score did not transfer across repositories for deciding that nothing relevant exists (S11).

These are preprints. I read the abstracts and the relevant sections, not every appendix.

### Filtering FTS5 by path

- The FTS5 documentation describes no path or hierarchy filter (S13). Putting a condition on a joined metadata column in the same `WHERE` clause applies the filter before `ORDER BY ... LIMIT`. That is ordinary SQL practice and my own inference.
- SQLite turns a prefix match into the range `column >= x AND column < y`. `LIKE` ignores ASCII case by default and uses an ordinary index only in specific collation modes (S14, section 5). Writing the range directly avoids escaping and case surprises.
- The trigram tokenizer matches substrings, and a quoted phrase longer than three characters matches as that whole substring. It can also accelerate `LIKE` and `GLOB`, except `LIKE` with `ESCAPE` (S13, 4.3.4).
- The hidden `rank` column is unweighted `bm25()`. `ORDER BY rank` can be faster than `ORDER BY bm25()` with a `LIMIT`, and weights can be attached with `rank MATCH 'bm25(10.0)'` (S13, 5.2).
- Zed's grep tool rejects unknown scoping parameters so that a mistake cannot silently widen the search (S4).

### Incremental and branch-aware indexes

- A lexical index has to be fresh, especially for the agent's own writes. A missed match sends the agent searching elsewhere. Embeddings tolerate some lag (S6).
- Cursor anchors its index to a git commit and layers later edits on top. It rebuilds after large drift such as a branch switch (S6, S7).
- Zoekt stores each file version once with a bitmask of the branches that contain it (S16).
- A work queue holds each key once. A key marked dirty while it is being processed runs again afterwards, and pausing holds delivery without discarding keys (S17).
- SQLite's `REPLACE` deletes the conflicting row before inserting, which breaks references to its rowid. `UPSERT` keeps the row (S15).

## Comparison with this implementation

| Area               | This implementation                                                                               | Verdict                                                                         |
| ------------------ | ------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------- |
| When to index      | Only for configured consumers. The default agent uses ripgrep and language-server navigation.     | Sound. Matches S1 to S5 and S7.                                                 |
| Embeddings         | Optional, built only with an embed model.                                                         | Sound, with one caveat: VS Code still selects the bundled MiniLM automatically. |
| Branch model       | Content stored once by hash, membership per folder and branch in `tag_catalog`.                   | Sound. Same idea as S16.                                                        |
| Snippet membership | A second record in `code_snippets_tags`, damaged by `REPLACE` and by partial untagging.           | Fixed below.                                                                    |
| Edits during a job | Queued while paused, dropped while a job ran.                                                     | Fixed below.                                                                    |
| Folder filter      | Applied before the limit, but in JavaScript over every candidate.                                 | Improved below.                                                                 |
| Slow branch lookup | Falls back to the last known branch.                                                              | Kept. A slightly stale branch is more useful than no results.                   |
| Lexical query      | OR over every trigram of the stemmed query, on chunks of about 500 tokens, fixed cut-off at -2.5. | Weak against S10, S11 and S13. Left for L3.                                     |
| Fusion             | Fixed shares (a quarter recent files, a quarter text, half embeddings), concatenated.             | Behind S10 and S11. Left for L3.                                                |
| Repo map           | Unranked, in path order.                                                                          | Behind S9. Left for L3.                                                         |

I measured the lexical query on this repository's `core` and `gui/src` TypeScript, cut into 21,303 pieces of 1,500 characters. For two ordinary questions, 12,000 to 13,400 pieces passed the -2.5 cut-off. In a separate check with a single indexed file, nothing passed. The same cut-off is too loose on a large corpus and too strict on a tiny one.

## What changed because of the research

1. **Edits during an active job are queued.** `refreshCodebaseIndexFiles` used to return without doing anything while another job ran, so a file saved then stayed stale until the next full refresh. Those files now go into the same queue as edits made while paused (`core/indexing/pausedEdits.ts`) and are applied when the job ends, following S6 and S17. Each file is held once. More than 50 files, or a deleted file, cause one full refresh. Nothing is replayed when no index is configured.
2. **Snippet membership has one source.** `@code` now reads `tag_catalog`, as the repo map already did, so databases damaged earlier list the right snippets without a migration. Writes keep an existing snippet row and its id, and untagging covers every snippet of the file (`core/indexing/snippetStore.ts`). The lookup is done explicitly because the unique indexes come from a one-time migration and are missing from a rebuilt database, where `UPSERT` would have no constraint to act on. Two plain lookup indexes were added.
3. **The folder filter runs inside the SQL query.** `core/indexing/directoryScope.ts` finds the spellings under which the folder is stored, such as `file:///c%3A/x` and `file:///C:/x`, and turns them into text ranges in the `WHERE` clause. Only the requested number of rows leaves SQLite, and the cut-off applies after the limit as it does without a folder.

On the same 21,303-piece corpus, with four queries and three folders, a folder search went from 23 to 198 ms before to 23 to 78 ms after. For the two longer questions it went from 118 to 198 ms down to 36 to 68 ms. These are single runs on an in-memory database on one Windows machine.

## Left for later

| Idea                                                                                   | Why later                                                                                                                                            |
| -------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| Decide whether D-107's default-on index and L3 are still wanted                        | S7 and S10 weaken the case made in `plans/codebase-index.md`. This is an owner decision. If L3 goes ahead, measure it against plain grep first (L4). |
| Word-level BM25 with identifier splitting, larger units, rank fusion, no fixed cut-off | Changes ranking for every user of a deprecated feature and needs a benchmark to tune. Belongs in L3.                                                 |
| A local index that accelerates `grep_search`                                           | The direction S6 took. It pays off mainly in very large repositories and is a new subsystem.                                                         |
| Ranked repo map                                                                        | Already part of L3.                                                                                                                                  |
| Stop auto-selecting the bundled MiniLM in VS Code                                      | Changes embedding behaviour for existing users and touches model selection outside this area.                                                        |
| Watch the file system for outside changes in VS Code                                   | More background work and more events to handle. A full refresh covers it.                                                                            |
| Repair full text rows missing from indexes built in the old order                      | Needs a scan and a rebuild heuristic. Rebuilding the index fixes it.                                                                                 |
| Delete all chunks of a removed file, and key shared content by path                    | Identical files in one workspace share a cache entry, so deleting more could remove a live file's chunks. Needs a change to the cache key.           |
| Drop `code_snippets_tags`                                                              | Harmless to keep, and an older version opening the same database still reads it.                                                                     |
| Store one canonical path form                                                          | Would remove the spelling lookup, which reads every distinct indexed path (about 0.2 s at 50,000 files). Needs a migration.                          |
| One copy of each vector, external-content FTS5                                         | Storage work that belongs with L12.                                                                                                                  |

## Not verified

- Whether Claude Code builds any index today. The explicit statement is from 2025, and the current docs only describe on-demand tools.
- Codex, Gemini CLI and Zed were judged from their tool lists and the files cited, not from a full reading of each repository.
- OpenCode and Goose were not examined.
