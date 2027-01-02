# Compaction inside an agent loop: state of the art, 2027-01-01

## Question and scope

How do current coding agents compact context in the middle of an agent loop, and what should Continuous change? The occasion was a turn that stopped at about 82% of a 524,288-token window with "the conversation changed while the summary was made". The scope is the IDE's compaction between tool rounds (`gui/src/redux/thunks/compactAtToolRound.ts`), the background summary (`prepareCompaction.ts`) and Compact now (`gui/src/util/compactConversation.ts`). The design this builds on is `cache-friendly-context-trimming.md` (rows C101 to C117, decision D9).

Every source below was read on 2027-01-01. Open-source behaviour comes from the default branch of each repository on that day. Only ideas were adopted.

## The fault that started this

`toolRoundCompactionNeed` takes its plan from the provider-scaled count, and when that gives no plan but the plain estimate is past the limit, from the plain estimate (added in `f4c1827ee1`). After the summary came back, the check recomputed only the scaled plan and compared ids. On that path the scaled plan is always absent, so every finished summary was discarded. The same comparison failed when the provider's count moved during the summary, when the stored plan was lost while the tail grew, and when the window changed, because the plan id mixes in the window and the model. Appended messages and background command reports alone did not fail it.

Structural facts from the owner's local sessions, read without changes:

- The server's count is typically 0.85 of the estimate (median of about 2,000 requests). At 82% estimated fill, any ratio under 0.854 takes the failing path.
- Single tool results of 20,000 to 36,000 estimated tokens arrive after the last count. About 300 tool definitions make a fixed head near 55,000 tokens.
- Identical summary requests of about 240,000 tokens were started several times within minutes and cut short. The cuts fall close to background command reports; one session holds 428 of them. A report is a user message, so the preparer took the loop for over and cancelled.
- The quoted first request is missing from 58 of 60 summaries in one session and 2 of 2 in another.
- The exact event at 82% is not in the recorded data. Requests since 2.88 peak near 308,000 tokens.

## State of the art

### Triggers and thresholds

| Agent         | Compacts at                                                                              | Background summary                                                 | Kept verbatim                                     |
| ------------- | ---------------------------------------------------------------------------------------- | ------------------------------------------------------------------ | ------------------------------------------------- |
| Claude Code   | About 367K on the default 400K window of 1M models, about 967K on 1M; settable per model | `precomputeCompactionEnabled`, on by default on subscription plans | Not documented                                    |
| Codex CLI     | 90% of the window                                                                        | At 65%, under development and off by default                       | Up to 20,000 tokens of user messages (local path) |
| OpenCode      | 15% of the window free, at least 16,000                                                  | 60,000 tokens before the limit, on by default                      | Configurable                                      |
| Gemini CLI    | 50%                                                                                      | None found                                                         | 30%                                               |
| Cline         | 90% of the usable input, itself 90% of the window                                        | None found                                                         | 20,000 tokens                                     |
| Amp           | 90%                                                                                      | Not documented                                                     | Not documented                                    |
| Anthropic API | 150,000 by default, 50,000 minimum, or on demand                                         | On demand, run by the client                                       | Chosen by the client                              |
| OpenAI API    | `compact_threshold`, 1,000 minimum, or on demand                                         | Possible through `/responses/compact`                              | Chosen by the server                              |

Sources: [Claude Code model config](https://code.claude.com/docs/en/model-config), [Claude Code settings](https://code.claude.com/docs/en/settings-reference), [Codex models](https://github.com/openai/codex/blob/main/codex-rs/protocol/src/openai_models.rs), [Codex config](https://github.com/openai/codex/blob/main/codex-rs/core/src/config/mod.rs), [Codex features](https://github.com/openai/codex/blob/main/codex-rs/features/src/lib.rs), [Codex compact.rs](https://github.com/openai/codex/blob/main/codex-rs/core/src/compact.rs), [OpenCode compaction](https://github.com/anomalyco/opencode/blob/dev/packages/core/src/session/compaction.ts), [OpenCode config](https://github.com/anomalyco/opencode/blob/dev/packages/schema/src/config/compaction.ts), [Gemini CLI compression](https://github.com/google-gemini/gemini-cli/blob/main/packages/core/src/context/chatCompressionService.ts), [Cline shared](https://github.com/cline/cline/blob/main/sdk/packages/core/src/extensions/context/compaction-shared.ts), [Amp, Rebuilt](https://ampcode.com/news/neo) (2026-05-06), [Anthropic threshold compaction](https://platform.claude.com/docs/en/build-with-claude/compaction-threshold), [OpenAI compaction](https://developers.openai.com/api/docs/guides/compaction).

- Every agent checked compacts automatically on hosted models. Amp removed its manual handoff in May 2026 for that reason.
- Claude Code moved 1M models to about 400K to lower the cost of long sessions and tells the user so. A measurement of one developer's traffic puts the cheap range between 239K and 453K, and finds corrections 2.37 times as frequent in the five steps after a compaction ([LangWatch](https://langwatch.ai/blog/context-tax-when-to-compact), 2026-08-02).
- OpenCode measures fill as the provider's last count plus an estimate of what came since, including tool results the provider never saw. It notes that single steps grow by about 22,000 tokens at p99.
- OpenCode and Cline do not compact automatically when the window is unknown.

### Background summaries and staleness

- [Anthropic, background compaction](https://platform.claude.com/docs/en/build-with-claude/compaction-background): record how many messages were sent, append only while the request runs, start no second one, and replace exactly those messages. Turns added meanwhile stay after the summary.
- [Codex async compaction](https://github.com/openai/codex/blob/main/codex-rs/core/src/session/async_compaction.rs) polls a pending result at checkpoints and waits for it when compaction is due. One attempt per history generation. [Installation](https://github.com/openai/codex/blob/main/codex-rs/core/src/session/compaction_replacement.rs) checks that the generation is the same and the history is at least as long as the prefix, then keeps the suffix. A rejected or still oversized result falls back to one foreground compaction ([v2 installation](https://github.com/openai/codex/blob/main/codex-rs/core/src/compact_remote_v2_installation.rs)).
- OpenCode holds the summary until compaction is due, waits for one still being written, and replaces it once the tail passes 40% of the budget. A plain-text summary serves any model. It is stale only when a compaction or revert replaced its start. After two failed background summaries none starts until the next compaction. It starts only while the prompt cache is warm.
- [Cline](https://github.com/cline/cline/blob/main/sdk/packages/core/src/extensions/context/compaction.ts) validates a compaction against a hash of the exact source prefix, and warns that a separately derived transcript rejects valid writes.
- Claude Code also compacts an idle conversation of 200,000 tokens or more shortly before its one-hour cache expires.

### Clearing tool results

- [Anthropic context editing](https://platform.claude.com/docs/en/build-with-claude/context-editing) clears the oldest tool results past 100,000 tokens, keeps the newest 3, and with `clear_at_least` does nothing unless enough is freed to pay for the lost cache.
- [Gemini CLI masking](https://github.com/google-gemini/gemini-cli/blob/main/packages/core/src/context/toolOutputMaskingService.ts) protects the newest 50,000 tokens of output and acts only when 30,000 can go. Before summarising it truncates old results past a 50,000-token budget.
- Masking old observations halves cost and matches summarisation on SWE-bench Verified ([The Complexity Trap](https://arxiv.org/abs/2508.21433)). Masking in batches keeps 95 to 98% prefix reuse ([Break Later or Never](https://doi.org/10.21203/rs.3.rs-11684582/v1), preprint, 2026-11-11).
- Model summaries keep at most 16% of recurring details, against 79% for mechanical extraction ([Compact-Bench](https://arxiv.org/abs/2610.31710), 2026-10-22).

### When summarising fails

- [Anthropic on-demand compaction](https://platform.claude.com/docs/en/build-with-claude/compaction-on-demand) sorts failures: more output room for a cut-off summary, fewer messages when it did not fit, no tools when the model called one, a retry for overload, and no retry after a refusal.
- OpenCode shrinks the request to 85, 70, 50 and 35% after "too long" rejections and shortens the transcript in grades, tool outputs first. It sends that transcript without tools.
- Codex drops the oldest item and retries when the summary request overflows, and can retry on the current model when compaction on the previous one failed.
- Cline falls back to deterministic trimming, and uses only that after a provider overflow. After a failed attempt Gemini CLI relies on truncation for later automatic attempts.
- Gemini CLI rejects a result larger than the input. Cline requires a strictly smaller result. Claude Code, as a last resort, summarises the whole conversation ([errors](https://code.claude.com/docs/en/errors)).

### Thrash protection, messages and recovery

- Claude Code stops when the context refills right after compaction several times in a row ([troubleshooting](https://code.claude.com/docs/en/troubleshooting)). The documented text is cut off; third-party reports quote "within 3 turns of the previous compact, 3 times in a row" ([omniscio](https://omniscio.com/guides/claude-code-compaction-errors)), which the official page does not confirm. The message names instruction files when they take most of the room ([changelog](https://github.com/anthropics/claude-code/blob/main/CHANGELOG.md)).
- Claude Code's errors name the cause and the way out: `Context limit reached · /compact or /clear to continue · auto-compact is off · /config to turn it on`, and `automatic compaction failed: <the underlying error>`.
- OpenCode shows a running compaction at once, also while it waits for a background summary. Cline emits started, completed and skipped notices.
- A survey of 617 compaction changes in 11 agents found about half protect state outside the text, such as goals and running work ([survey](https://nupoorneha.substack.com/p/context-compaction-in-coding-agents), 2026-11-23; secondary, not checked).

Not verified: Claude Code's and Amp's internals, and what Amp does when a summary fails.

## Comparison with Continuous before this change

| Topic                 | Continuous on 2.92                                  | Verdict                                                   |
| --------------------- | --------------------------------------------------- | --------------------------------------------------------- |
| Thresholds            | 81% local, 90% cloud; prepare at 70% and 75%        | In line                                                   |
| Staleness             | Equality of a recomputed plan id                    | Out of line; the design itself said only span edits count |
| Summary in flight     | Aborted and started again                           | Out of line                                               |
| Fill                  | Whole history scaled to the last count              | Hid new tool results                                      |
| Failure               | One attempt, then stop                              | Out of line                                               |
| Room after compacting | Not checked                                         | Out of line                                               |
| Loops                 | No guard                                            | Out of line                                               |
| Recovery              | Text only                                           | Behind Claude Code                                        |
| Large spans           | Deduplicated, summarised in parts, overflow retried | Sound                                                     |
| History kept          | Summarised turns stay saved, with `recall`          | Sound                                                     |
| Cloud default         | No automatic summary (D9)                           | Deliberate; see below                                     |

## What changed

- **Staleness by span** (`core/util/compactionSpan.ts`). A summary holds while the messages it covers and the summary before them are unchanged, no newer summary exists and no tool call is split. Ids, metadata and reasoning are ignored. The same rule serves tool rounds, prepared summaries and Compact now. A changed window or model no longer discards a summary, which departs from C103 and follows OpenCode.
- **Reuse** (`compactionFlights.ts`, `core/util/sharedSummaries.ts`). A due compaction and Compact now wait for the background summary. In core a shared request stops only when all callers stop, and a stopped one is never joined. Reports and key presses no longer cancel it inside a loop. Two failures end background attempts for that stretch.
- **Fill** (`measuredFill.ts`). The provider's count is compared with what it covered, and later items are added. A subagent's usage no longer replaces it.
- **Retry** (`core/util/compactionFallback.ts`, `compactionRun.ts`). One more attempt: the same request after a passing fault, or a lighter one without tools, with long tool output clipped, half-size parts and twice the reply room. Permanent errors are not retried.
- **Room** (`compactionRoom.ts`). A boundary whose tail passed 40% of the limit moves later. A summary that does not shrink is refused. One more compaction runs if the result is still over the limit.
- **Loop guard.** The third refill in a row within three steps stops automatic compaction.
- **Message and recovery** (`compactionBlocked.ts`, `compactionRecovery.ts`, `CompactionRecoveryActions.tsx`). The cause, the fill, the limit and the remedy, with buttons to retry or compact, clear old tool results in one batch, continue, or open the model's settings. Failures are kept per session.
- **First request** is quoted again by Compact now and on later compactions.

Kept on purpose: nothing is dropped or cleared without the user's choice (2.90), the unscaled trigger, and in-loop preparation (2.86), although D9 had ruled the last out. Clearing tool results is offered and never automatic.

## Left for later

- **Cloud auto-compaction.** D9 allows only a ready summary until C114 charges compaction to loop budgets. Since 2.90 that stops a cloud loop at 90% unless a summary was prepared. Recommendation: build C114, then compact automatically on cloud models by default, or at least when `plannedCompaction` is on. Today that setting only prepares summaries there.
- **The unscaled trigger.** Core calibrates its estimate, so triggering on the plain estimate compacts early, near 65 to 70% of the real window for this setup. Passing core's calibration to the GUI would recover that room. It was added deliberately in 2.86 and is left alone.
- **A token target in the IDE.** `thresholdsForTarget` (`core/llm/compactionTarget.ts`) exists and only the CLI uses it. Wiring `autoCompactTokens` would match Claude Code's `/autocompact`.
- **In-loop preparation on a single-slot server.** Requests there are serialised, so preparing early saves no time. Worth an owner decision against D9.
- **Automatic batched clearing** before summarising (C112, V10, VA3), after a replay on real traffic.
- **Provider-side compaction.** OpenAI's result is opaque and tied to one provider; Anthropic's is in beta.
- **Last-resort summary of the whole conversation** and a focused `/compact` instruction.
- **CLI.** It has no such fault: one counting path, and summaries made synchronously. Its prepared summary is still keyed by plan id and held in a module global, and a failed prepare is tried again on the next turn.
