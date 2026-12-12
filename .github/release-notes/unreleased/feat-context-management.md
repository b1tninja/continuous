## New

- After a conversation is compacted, the agent can look up what the summary replaced. `search_history` searches the conversation's earlier messages and tool results by keyword and returns short excerpts with ids, and `recall` returns the full text of an id. Both read the saved session, so they work after the editor is restarted. `cn` has the same tools as `SearchHistory` and `Recall`. Neither is offered before the first compaction, so a short conversation's requests are unchanged.
- A compaction summary now ends with a short list of the tool results it replaced that can still be read in full, each with the id `recall` takes. The list is capped at 24 results and 2,000 characters.
- `npm run replay:context` in `core` replays recorded sessions against masking and compaction strategies and reports, for each, the context kept, the compactions, the references that would no longer resolve and the re-reads forced.

## Behaviour changes

- History ageing (`CONTINUE_HISTORY_AGEING`, still off by default) masks replaced copies first: a file read that a later read covers, or a command run again with the same arguments, before it masks results for their age alone. A placeholder now names the call (`read_file src/parser.ts`) and, for a replaced copy, the id of the newer one.
- With history ageing on, a masked result's id is its place in the saved session (`r12`), so it can be recalled after a compaction or a restart. The tool is `recall`, with an `id`; it replaces `recall_masked_result` and its `handle`.

## Fixes

- `npm run replay:ageing` failed to start on the current test runner; it runs again.
