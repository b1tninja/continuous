# Context, cache, cost and `/copy` in terminal coding agents (2027-01-01)

## Question and scope

How do current terminal coding agents show context usage, prompt cache diagnostics and cost, and how does their `/copy` reach the clipboard over SSH, inside tmux and on Windows? This note compares the answers with the `cn` work for rows J0, V1, UX44, J8 and J10 and records what changed because of them. The earlier designs are [area-caching-cost-visibility.md](area-caching-cost-visibility.md) section 6.6 and [copy-as-markdown.md](copy-as-markdown.md) section 12.1.

Every source below was read on 2027-01-01. Open-source projects were read at the head of their default branch. Only ideas were adopted; no code was copied.

| Ref | Source                                                                                                                                                                                                                      | Read       |
| --- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------- |
| S1  | Claude Code commands, <https://code.claude.com/docs/en/commands>                                                                                                                                                            | 2027-01-01 |
| S2  | Claude Code costs, <https://code.claude.com/docs/en/costs>                                                                                                                                                                  | 2027-01-01 |
| S3  | Claude Code status line, <https://code.claude.com/docs/en/statusline>                                                                                                                                                       | 2027-01-01 |
| S4  | Claude Code prompt caching, <https://code.claude.com/docs/en/prompt-caching>                                                                                                                                                | 2027-01-01 |
| S5  | Claude Code errors, <https://code.claude.com/docs/en/errors#context-exceeds-the-token-limit>                                                                                                                                | 2027-01-01 |
| S6  | Claude Code changelog, <https://github.com/anthropics/claude-code/blob/main/CHANGELOG.md>                                                                                                                                   | 2027-01-01 |
| S7  | Claude Code terminal setup, <https://code.claude.com/docs/en/terminal-config>                                                                                                                                               | 2027-01-01 |
| S8  | Codex `/status`, <https://github.com/openai/codex/tree/main/codex-rs/tui/src/status>                                                                                                                                        | 2027-01-01 |
| S9  | Codex clipboard, <https://github.com/openai/codex/blob/main/codex-rs/tui/src/clipboard_copy.rs> and <https://github.com/openai/codex/blob/main/codex-rs/tui/src/clipboard_copy/wsl.rs>                                      | 2027-01-01 |
| S10 | Codex tmux and routing, <https://github.com/openai/codex/blob/main/codex-rs/tui/src/terminal_capabilities/tmux_clipboard.rs> and <https://github.com/openai/codex/blob/main/codex-rs/tui/src/terminal_capabilities.rs>      | 2027-01-01 |
| S11 | Codex copy picker, <https://github.com/openai/codex/blob/main/codex-rs/tui/src/chatwidget/copy_picker.rs>                                                                                                                   | 2027-01-01 |
| S12 | Gemini CLI commands, <https://github.com/google-gemini/gemini-cli/blob/main/docs/reference/commands.md>                                                                                                                     | 2027-01-01 |
| S13 | Gemini CLI copy, <https://github.com/google-gemini/gemini-cli/blob/main/packages/cli/src/ui/utils/commandUtils.ts>                                                                                                          | 2027-01-01 |
| S14 | Gemini CLI usage, <https://github.com/google-gemini/gemini-cli/blob/main/packages/cli/src/ui/components/ModelStatsDisplay.tsx> and `ContextUsageDisplay.tsx` beside it                                                      | 2027-01-01 |
| S15 | Qwen Code context, <https://github.com/QwenLM/qwen-code/blob/main/docs/users/features/context-cost.md> and <https://github.com/QwenLM/qwen-code/blob/main/packages/cli/src/ui/commands/contextCommand.ts>                   | 2027-01-01 |
| S16 | Qwen Code commands, <https://github.com/QwenLM/qwen-code/blob/main/docs/users/features/commands.md>                                                                                                                         | 2027-01-01 |
| S17 | Qwen Code copy, <https://github.com/QwenLM/qwen-code/blob/main/packages/cli/src/ui/commands/copyCommand.ts>, `../utils/commandUtils.ts` and `../utils/clipboardUtils.ts`                                                    | 2027-01-01 |
| S18 | OpenCode context, <https://github.com/anomalyco/opencode/blob/dev/packages/tui/src/feature-plugins/sidebar/context.tsx> and <https://github.com/anomalyco/opencode/blob/dev/packages/tui/src/util/session.ts>               | 2027-01-01 |
| S19 | OpenCode clipboard, <https://github.com/anomalyco/opencode/blob/dev/packages/tui/src/clipboard.ts> and <https://github.com/anomalyco/opencode/blob/dev/packages/cli-rs/parity/deviations/OT2035-clipboard-terminal-last.md> | 2027-01-01 |
| S20 | GitHub Copilot context, <https://docs.github.com/en/copilot/concepts/prompting-and-context/context-management>                                                                                                              | 2027-01-01 |
| S21 | xterm control sequences (patch 413), <https://invisible-island.net/xterm/ctlseqs/ctlseqs.html>                                                                                                                              | 2027-01-01 |
| S22 | tmux clipboard wiki, <https://github.com/tmux/tmux/wiki/Clipboard>                                                                                                                                                          | 2027-01-01 |
| S23 | tmux source and manual, <https://github.com/tmux/tmux> (`tmux.1`, `CHANGES`, `options-table.c`, `cmd-load-buffer.c`, `tty.c`, `tmux.h`)                                                                                     | 2027-01-01 |
| S24 | Origin of the 100,000-byte figure, <https://sunaku.github.io/tmux-yank-osc52.html>                                                                                                                                          | 2027-01-01 |
| S25 | Linux terminal support tests, <https://terminal.ninja/tools/linux-terminal-feature-support/>                                                                                                                                | 2027-01-01 |
| S26 | PowerShell `Set-Clipboard`, <https://learn.microsoft.com/en-us/powershell/module/microsoft.powershell.management/set-clipboard>                                                                                             | 2027-01-01 |
| S27 | `clip.exe` encoding report, <https://github.com/microsoft/WSL/issues/11047>                                                                                                                                                 | 2027-01-01 |
| S28 | OpenCode key bindings, <https://github.com/anomalyco/opencode/blob/dev/services/site/src/docs/content/cli/keybinds.mdx>                                                                                                     | 2027-01-01 |

## State of the art

### Context usage

- **A breakdown by category, with a detail switch.** Claude Code's `/context [all]` draws a grid, suggests savings and expands per-item rows with `all` (S1). Qwen Code has `/context` and `/context detail` for each tool, MCP tool, context file and skill (S15, S16). Copilot CLI lists system prompt, custom instructions, built-in tools, MCP tools, messages, free space and a buffer (S20).
- **Others show one figure.** Codex `/status` prints the percentage left with used and total tokens (S8). Gemini CLI colours a footer percentage at the compression threshold and again at 100% (S14). OpenCode's sidebar shows tokens, percentage, cache share and spend (S18).
- **The total comes from the provider.** Qwen Code builds on a snapshot of the last request and says when usage is estimated (S15). Its categories are unscaled local estimates, so they need not add up to the total (S15). Claude Code's `/context` adds an estimate for messages since the last response, and its status line drops the last usage after `/compact` (S3).
- **Going over is stated plainly.** Claude Code puts a warning at the top with the excess and the command that frees space, and has a second form for passing a compaction window (S5). Qwen Code names the compaction tier (S15).
- **`/memory` means agent memory.** Claude Code, Gemini CLI and Qwen Code all use it for instructions or saved notes; process memory goes under `/heapdump` or `/doctor memory` (S1, S12, S16).

### Prompt cache and cost

- Claude Code is the only one found that diagnoses misses. `/usage` has one line with requests, the share of input read from cache, misses with the likely cause of the last, expected rebuilds, and whether the cache is warm (S2). The same data is a `prompt_cache` object for scripts (S3).
- It counts a rebuild after compaction or tool-result clearing as an expected rebuild and leaves subagents out (S2, S3). Each model has its own cache, and switching models is listed among the actions that invalidate it (S4). Whether a switch counts as a miss there is **unverified**.
- Its miss threshold is more than 5% and at least 2,000 tokens of what could have been read (S3). Causes are codes such as `tools_changed`, with counts of tools added and removed (S3).
- Gemini CLI shows cache reads as a percentage per model (S14). OpenCode shows the last request's cached share and marks a cold start (S18). Codex leaves cached input out of its token usage row and shows it separately in billed tokens (S8).
- Cost is labelled as an estimate: "Estimated cost" in Claude Code, computed locally from list prices (S2), and a `~` prefix in Codex (S8). Spend against a limit appears as used of limit with a percentage or bar (S3, S8). Claude Code's percentage can pass 100 (S3).

### `/copy`

| Agent       | What it copies                                                                | Route                                                                 |
| ----------- | ----------------------------------------------------------------------------- | --------------------------------------------------------------------- |
| Claude Code | Nth-latest reply; picker for code blocks and quotes; `w` saves to a file (S1) | Closed source. Uses the tmux buffer (S6)                              |
| Codex       | Whole reply, a code block or a quote, from a picker (S11)                     | Native first, then OSC 52; in tmux and over SSH also forwards (S9)    |
| Qwen Code   | `/copy [N] [code] [index]` or a language name, last block by default (S17)    | Helper first, OSC 52 on Linux when helpers fail (S17)                 |
| Gemini CLI  | Last reply (S12)                                                              | OSC 52 over SSH, WSL and Windows Terminal; clipboardy elsewhere (S13) |
| OpenCode    | A message, by key binding (S28)                                               | Host and terminal together (S19)                                      |

- **OSC 52 is unacknowledged.** A write has no reply (S21). Codex says delivery is unconfirmed and points to `/export` (S9); Claude Code stopped claiming success over SSH in 2.1.326 (S6).
- **SSH.** `Set-Clipboard` over SSH fills the remote machine's clipboard, and PowerShell added an OSC 52 switch for that reason (S26). Codex prefers the terminal in VS Code dev containers (S10).
- **tmux.** The default `set-clipboard external` ignores OSC 52 from inside a pane, and `allow-passthrough` has been off by default since 3.3 (S22, S23). `tmux load-buffer -w` (3.2+) sends through tmux itself. It checks neither the option nor delivery (S23), so Codex first checks that the option is not `off`, that a client is attached to this session and that the client has `Ms` (S10). Codex forwards through tmux even after a native copy, because a client may attach later from elsewhere (S9).
- **GNU screen** drops OSC 52. Codex and Gemini CLI wrap it in DCS pieces of 252 and 240 bytes (S9, S13).
- **Size.** The xterm specification gives no limit (S21). The common figure of 100,000 encoded bytes appears in a 2014 write-up (S24). Gemini CLI truncates at that size (S13), Qwen Code refuses above 75,000 raw bytes (S17) and Codex above 100,000 (S9). tmux itself accepts 1 MiB per sequence (S23). Limits of individual terminals are **unverified**.
- **Support.** xterm and iTerm2 need it enabled (S7, S22). GNOME Terminal and Ptyxis did not accept it in October 2026 tests (S25), and some VTE versions print the sequence (S22). Windows Terminal supports it (S26).
- **Windows Unicode.** `clip.exe` decodes piped UTF-8 with the console code page (S27). Claude Code moved to `Set-Clipboard` in 2.1.70 and later took copied text out of command-line arguments (S6). Codex uses `clip.exe` only for one-line ASCII and otherwise PowerShell reading UTF-8 from stdin, with a 5-second limit (S9). Qwen Code switches the code page before `clip` (S17).

## Comparison

| Topic                          | `cn` before this research                                             | Verdict                                                                    |
| ------------------------------ | --------------------------------------------------------------------- | -------------------------------------------------------------------------- |
| Breakdown and `/context all`   | Categories, groups per MCP server, calls per tool, five largest items | Matches or exceeds peers                                                   |
| Source of the numbers          | Captured last request, provider total, estimate after compaction      | Sound. Scaling keeps the sum equal to the total, which the design requires |
| Over the window                | A full bar and 0 free                                                 | Gap                                                                        |
| Memory under `/context memory` | `/memory` left for notes                                              | Confirmed                                                                  |
| Cache causes and read share    | Model switch and compaction counted as misses                         | Gap: expected rebuilds                                                     |
| Cache summary                  | Only in `/info` and at exit                                           | Gap in `/context`                                                          |
| Cost and budget                | `estimate`, `not priced`, spent of cap, may pass 100%                 | Sound                                                                      |
| tmux                           | Worked only with `set-clipboard on`                                   | Gap: failed on default tmux                                                |
| GNU screen                     | Always a file                                                         | Gap                                                                        |
| Code blocks                    | Whole reply only                                                      | Gap                                                                        |
| OSC 52 limit and wording       | 100,000 encoded bytes, refused whole, unconfirmed wording             | Sound. Truncating would hand over part of a reply silently                 |
| Windows                        | `Set-Clipboard`, UTF-8 on stdin, 5-second limit                       | Sound                                                                      |

## What changed

1. **tmux.** `/copy` uses `tmux load-buffer -w` for the client attached to this pane's session, after checking `set-clipboard`, attachment and `Ms` (`extensions/cli/src/util/tmuxClipboard.ts`). `off` is respected. After a helper succeeds inside tmux the text is also forwarded, except in VTE terminals. Older tmux with `set-clipboard on` still gets the plain sequence.
2. **GNU screen.** The sequence goes through in 240-byte DCS pieces. Both routes were checked against tmux 3.6 and screen 4.09 on a private pseudo-terminal.
3. **Oversized copies** say that the text was too long for the terminal's clipboard when they land in a file.
4. **`/copy [n] code [k]`** copies one fenced block, the last by default (`extensions/cli/src/export/codeBlocks.ts`). The block is cut after the whole reply is masked.
5. **Expected rebuilds.** A model switch, a compaction and more tool results left out to fit now count in `promptCache.expectedRebuilds`, with the cause in `lastRebuild`. Model switches are included to agree with the IDE's summary.
6. **`/context`** warns under the bar when the context exceeds the window, notes when the compaction point is passed, shows the cached share of the last request and the run's cache summary, points to `/context all` and accepts `detail`.

## Left for later

- **`warm` and `ttl` in `promptCache`.** `cn` defaults to the automatic lifetime, which the adapter chooses per request, and the Anthropic adapter does not report it. A guess of 5 minutes would often be wrong. The adapters need to report the lifetime first.
- **A lower miss threshold, cause codes and per-cause counts.** Changing the threshold alters existing `misses` figures and should be decided together with the IDE.
- **Optimisation suggestions in `/context`.** These are row J2.
- **Per-model usage and a per-turn cost in the footer.** `/info` covers totals; the footer is the rest of J10.
- **An interactive copy picker, quotes and selection by language.** A picker needs new terminal UI; the argument form covers the main need.
- **Dev container detection and tmux DCS passthrough.** The first needs checking on real setups. Passthrough is off by default and would bypass `set-clipboard off`.
- **PowerShell in Constrained Language Mode.** The helper uses .NET calls that this mode is expected to block (**unverified**); `/copy` then falls through to OSC 52.
