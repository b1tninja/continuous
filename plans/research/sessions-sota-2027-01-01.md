# Storing and paging long session history, January 2027

Written 2027-01-01 for roadmap rows V3, V5 and V8. Every source below was read on 2027-01-01. Earlier design: `plans/memory-and-history.md`.

## Question and scope

How do current coding agents and chat clients keep very long conversation histories usable? The note covers four things: resuming from a compaction checkpoint, loading older ranges in a windowed chat view, searching and jumping into history that is not loaded, and keeping fork, export, rewind and summary deletion consistent.

The implementation compared here is the partial open of a long compacted session. Core sends stubs for most items before the newest summary (`core/util/unloadedHistory*.ts`), and the chat fills them on demand (`gui/src/redux/thunks/unloadedHistory.ts`).

## Sources

| Key | Source                                                                                                                                                                                                                                                                                                                                                                                                                                                       | Published                       | Read       |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------- | ---------- |
| S1  | Codex [rollout reconstruction](https://github.com/openai/codex/blob/main/codex-rs/core/src/session/rollout_reconstruction.rs), [model context scan](https://github.com/openai/codex/blob/main/codex-rs/rollout/src/model_context.rs), [PR 47365](https://github.com/openai/codex/pull/47365)                                                                                                                                                                 | `main`; PR merged 2026-09-22    | 2027-01-01 |
| S2  | Codex [app-server README](https://github.com/openai/codex/blob/27c05a52/codex-rs/app-server/README.md), [commit da61f7d](https://github.com/openai/codex/commit/da61f7d8e168e7ad2b88714d2133db5f38821306)                                                                                                                                                                                                                                                    | commit 2026-07-15               | 2027-01-01 |
| S3  | Codex local thread store: [fork](https://github.com/openai/codex/blob/main/codex-rs/thread-store/src/local/paginated_fork.rs), [revert](https://github.com/openai/codex/blob/main/codex-rs/thread-store/src/local/revert_thread.rs), [search](https://github.com/openai/codex/blob/main/codex-rs/thread-store/src/local/thread_history/search.rs), [revision](https://github.com/openai/codex/blob/main/codex-rs/thread-store/src/local/history_revision.rs) | `main`                          | 2027-01-01 |
| S4  | Claude Code docs: [sessions](https://code.claude.com/docs/en/sessions), [checkpointing](https://code.claude.com/docs/en/checkpointing)                                                                                                                                                                                                                                                                                                                       | undated                         | 2027-01-01 |
| S5  | Clawdipedia, unofficial: [transcript format](https://clawdipedia.cc/reference/transcript-format)                                                                                                                                                                                                                                                                                                                                                             | undated                         | 2027-01-01 |
| S6  | Gemini CLI [chatRecordingService.ts](https://github.com/google-gemini/gemini-cli/blob/main/packages/core/src/services/chatRecordingService.ts), [chatRecordingTypes.ts](https://github.com/google-gemini/gemini-cli/blob/main/packages/core/src/services/chatRecordingTypes.ts), [PR 23749](https://github.com/google-gemini/gemini-cli/pull/23749)                                                                                                          | `main`; PR merged 2026-04-09    | 2027-01-01 |
| S7  | OpenCode [session history](https://github.com/anomalyco/opencode/blob/dev/packages/core/src/session/history.ts), [revert](https://github.com/anomalyco/opencode/blob/dev/packages/core/src/session/revert.ts), [messages API](https://github.com/anomalyco/opencode/blob/dev/packages/protocol/src/groups/message.ts)                                                                                                                                        | `dev`                           | 2027-01-01 |
| S8  | TanStack Virtual [chat guide](https://tanstack.com/virtual/latest/docs/chat), [API](https://tanstack.com/virtual/latest/docs/api/virtualizer); Virtuoso [message list](https://virtuoso.dev/message-list/imperative-data-api/)                                                                                                                                                                                                                               | undated                         | 2027-01-01 |
| S9  | Element Web [TimelinePanel.tsx](https://github.com/element-hq/element-web/blob/develop/apps/web/src/components/structures/TimelinePanel.tsx), [PR 35543](https://github.com/element-hq/element-web/pull/35543)                                                                                                                                                                                                                                               | `develop`; PR merged 2026-11-12 | 2027-01-01 |
| S10 | Zulip [get messages](https://zulip.com/api/get-messages), [narrows](https://zulip.com/api/construct-narrow), [loading indicator commit](https://github.com/zulip/zulip/commit/31c1af990e073171289c8637a9eae13da5178736)                                                                                                                                                                                                                                      | docs undated; commit 2026-10-16 | 2027-01-01 |

## State of the art

### Resuming from a compaction checkpoint

- Codex scans a paginated rollout backwards and stops at the newest compaction that carries both replacement history and a window number. If the newest compaction lacks either, it replays the whole rollout and does not fall back to an older one. Legacy rollouts take the full path (S1).
- The Codex checkpoint also stores what later turns need from before it: retained context, the reviewer's history, and resume metadata such as the previous turn's settings. PR 47365 added tests that bounded and full replay agree (S1).
- Claude Code resumes a compacted session from the last summary, the messages that compaction kept, and everything since. Background work that ended with the previous process appears as a note that it did not finish (S4).
- An unofficial reading of Claude Code's loader says it skips lines before the last `compact_boundary`, also loads the kept messages that line names, and aborts when one is missing (S5). This is not verified against an official source.
- OpenCode reads SQLite rows from the latest completed compaction, or from the first message that compaction keeps. A provider-native compaction that the target model cannot replay is skipped in favour of the one before it. Separate queries fetch only user inputs, unfinished assistant messages or the first user message (S7).
- Gemini CLI keeps the newest 50 messages in memory, plus an index of every message and tool call with content fingerprints. A full read from disk is cached through a `WeakRef` (S6).
- OpenCode caps its decoded history cache at 64 MiB, evicts idle sessions, and leaves media as references for clients that fetch it themselves (S7).

### Paging and scroll anchoring

- Codex pages turns and items by cursor and returns backward cursors on resume, so a client hydrates older history while live events arrive (S2). OpenCode's messages API pages by opaque cursor, at most 200 per page (S7).
- TanStack Virtual anchors a prepend by finding the same keyed item before and after the change, which requires stable keys. It follows appended output only when the view was already at the end (S8). Virtuoso's message list adjusts the scroll position on prepend in the same way (S8).
- TanStack names a "Load earlier messages" header as content whose height changes. When the browser's scroll anchoring is off, the application has to move the scroll position by that change itself (S8).
- Element pages 50 events at a time and shows a spinner while a timeline loads (S9). Zulip keeps its top loading indicator up for at least 750 ms so that a fast fetch does not flash (S10).

### Search and jump into unloaded history

- Codex `thread/searchOccurrences` runs a literal, case-insensitive search inside one paginated thread over user messages and final assistant messages. Each hit carries a snippet and a cursor that loads the containing turn (S2, S3).
- Zulip fetches `num_before` and `num_after` messages around an anchor and reports whether either end was reached. Search is the same endpoint with a filter (S10).
- Element loads a window around the target event, centres it by default and highlights it. A failed load offers a way back to the live end (S9).
- Element's newer timeline sends every jump through one entry point. A new jump replaces the queued one, and search results, pins and replies all highlight their target (S9).

### Fork, export and rewind

- Codex forks from stored history under a reservation on the source, and the local store lets a fork reference the immutable prefix. A revert writes a new rollout that references the retained prefix and switches one SQLite pointer. When pagination was first enabled, operations that still needed full history were rejected (S2, S3).
- Codex reuses a snapshot for resume only if the file's metadata is unchanged (S3).
- Claude Code's `/branch` copies the transcript and leaves the original unchanged. `/export` writes a rendered transcript. Two processes resuming the same session can lose messages (S4).
- Gemini CLI records a rewind as a `$rewindTo` line and reloads evicted messages from disk. If that read fails, it continues with the partial window. An unreadable file is preserved beside the rewritten one (S6).
- OpenCode resolves the revert boundary in the database, fails if the message is unknown, and reads the affected rows from storage (S7).
- None of these sources describes deleting a compaction summary to bring the original messages back.

## Comparison with this implementation

| Concern                        | State of the art                                             | This implementation                                                                                                                                        |
| ------------------------------ | ------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Boundary                       | Newest complete compaction; full load on doubt               | Same. A `.json` file, a damaged or incomplete log, queued writes, a Loop or an unreadable item opens whole                                                 |
| State from before the boundary | Stored in the checkpoint                                     | Derived at open and carried on stubs: rule files, result ids, the newest 30 calls for the reviewer. User messages and live background commands stay loaded |
| Equivalence                    | Bounded and full replay tested equal                         | Tests compare the request byte for byte                                                                                                                    |
| Identity of unloaded items     | Stable ids and cursors                                       | Each stub holds a hash of its item and is filled with that item or refused                                                                                 |
| Fork and rewind                | Done in storage, often by reference                          | The chat loads the whole history first and stops if it cannot                                                                                              |
| Export                         | From storage                                                 | `history/share` reads the file in core                                                                                                                     |
| Concurrent writers             | Locks, or documented loss                                    | A divergence saves a copy with the real items                                                                                                              |
| Prepend anchoring              | Stable keys, header height included                          | Stable keys and anchoring; header height was missing                                                                                                       |
| In-chat search                 | Server-side, then load around a hit                          | Loaded the whole prefix into the chat                                                                                                                      |
| Jump                           | Context around the target, centred, highlighted, latest wins | Loaded from the target's turn, aligned to the top, unmarked                                                                                                |
| Memory in the backend          | Reverse scan or indexed query, byte-capped cache             | Core decodes the whole log at open and holds encoded prefixes for 6 sessions                                                                               |

Three differences are deliberate:

- Loading the whole history before a fork or rewind costs more than a fork by reference. It keeps one code path for those operations and needs no change to the log format.
- A failed read refuses the operation. Gemini CLI's fallback to the partial window would be the kind of silent loss this work set out to prevent.
- Earlier messages load on request. Loading on scroll suits feeds of short messages, while here one chunk can hold 200 items with tool output, and the count of hidden messages tells the person where they are.

## What changed because of the research

1. **Search inside unloaded history** (S2, S3). `history/loadRange` accepts `find`. Core matches the text of the messages the stubs stand for and returns only their indexes (`core/util/unloadedFind.ts`, `core/util/unloadedFindStore.ts`). For items core holds, tool output is not read. The find widget shows the number of earlier matches and goes to the newest, loading only from there on (`gui/src/pages/gui/FindInEarlier.tsx`). Before, this loaded and rendered the entire prefix.
2. **Better jumps** (S9, S10). A jump loads a few messages above the target, centres it when it fits, and outlines it for three seconds. Only the latest jump lands. A notice shows while a History result loads, and screen readers are told (`gui/src/redux/thunks/revealHistory.ts`, `gui/src/pages/gui/chatReveal.ts`).
3. **Anchoring that includes the header** (S8). The transcript turns the browser's anchoring off, so it now also compensates when the control above the list shrinks or disappears. An explicit load stops following the latest reply, which keeps the place when the loaded tail was short (`gui/src/pages/gui/ChatTranscript.tsx`).

In a headless Chromium run of the chat with a mocked backend, the row being read moved by 1 px across a prepend, including when the control disappeared.

## Left for later

- **Bounded reads in core.** Storing the resume state with each summary, as Codex does, would let core stop reading at the checkpoint. It changes the log format and needs a migration story.
- **A byte cap on held prefixes.** The held items let a window keep its own history after another window rewrote the file. Capping them by bytes trades that away, so it should come with a durable place for them or with immutable segments.
- **An aging policy by count, bytes and age** (V5). Items go cold only at open, and only before a summary. The defaults in decision D2 of `plans/memory-and-history.md` are still guesses.
- **A detached window around a far hit.** A jump near the start of a long session still loads everything after it. A gap in the middle needs paging in both directions.
- **Fork and rewind by reference** in core, so that neither loads the prefix into the chat.
- **Search over tool output and an index.** Matching is a linear scan of message text. A full-text index pays off once sessions outgrow that.
- **Jumps to hits that are already loaded.** Opening such a hit from History still shows the latest messages, as before this work.
- **A minimum display time for the loading notice.** Local reads are usually fast, and the notice is only for jumps from History.

## Not verified

- Claude Code's loader internals come from an unofficial source (S5). The official docs say the entry format is internal.
- Several OpenCode pull requests on pagination and bounded hydration (8535, 8996, 31638, 39930) were closed without merging, so nothing here relies on them.
- The Codex README was read at commit 27c05a52. Some of the methods it describes are marked experimental.
- No measurements of the other products were taken. Claims about them come from their source and documentation.
