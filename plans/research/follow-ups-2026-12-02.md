# Follow-ups after the pull requests of 2026-12-01 and 02

Date: 2026-12-02. The rows of Track FU in [`../ROADMAP.md`](../ROADMAP.md) are this note's findings.

## 1. What this is

Seven pull requests were opened in two days, and eight Dependabot pull requests were merged:

| Pull request | What it does                                                                                                                                    | State on 2026-12-02 |
| ------------ | ----------------------------------------------------------------------------------------------------------------------------------------------- | ------------------- |
| #1083        | IDGAF is a level again on Context use, Tool use, File edits and Web; it leaves deny, ask and floor rules unread; safety checks follow switches  | open                |
| #1084        | MCP: environment, `envFile`, passthrough and certificate settings for local servers, folder detection, a settings form for the passthrough list | open                |
| #1098        | `cn` asks once more after an empty reply to a tool result; the chat log keeps the cap that was sent                                             | open                |
| #1099        | Stop reasons for Bedrock and Gemini; context windows that stay as configured (on top of #1098)                                                  | open                |
| #1100        | MCP: stale connection attempts, stopped servers reported, secrets kept from the settings page (on top of #1084)                                 | open                |
| #1101        | `cn` ends a silent model stream; `mcp-remote` runs only when allowed                                                                            | open                |
| #1102        | `cross-spawn` 7.1.2 and `minimatch` 11.0.10 in the core, GUI, `cn` and VS Code lockfiles                                                        | open                |
| #1090-#1097  | Dependabot: `cross-spawn` (openai-adapters), `minimatch` and `tar` 8 (binary), five test-sandbox bumps                                          | merged              |

Reviewing them left work that none of them does. This note records it, with where it was seen in the code.

## 2. How it was checked

- Six read-only passes over the code, one per section below, each against the branch that holds the work: `origin/feat/idgaf-restore` for section 3, `origin/fix/mcp-connection-lifecycle` for section 4, `origin/main` for section 5, `origin/fix/stop-reasons-and-windows` for section 6.
- Nothing in this note was run unless it says so. A claim marked **not reproduced** was read from the code only and needs a test before it is fixed.
- The alert counts in section 7 are from the repository's Dependabot alerts on 2026-12-02.
- One claim was checked a second time by hand because of its weight: section 5.2.

## 3. Permissions, after #1083

1. **The "would have objected" record has readers and no writer.** `IdgafOverride` is defined in `core/tools/permissions/evaluate.ts` and removed from the result in the same file; nothing assigns it. It is still read by the audit hook, record, index and overview, the decision timer, the heads-up thunk, the level text, the approval countdown in `cn`, the stream-JSON events and the audit overview panel. `numIdgafObjections` in the stream-JSON result is a constant 0. Two ways out: remove the readers (keep loading old audit lines that carry `wouldHave`), or produce the record again by evaluating the call a second time with its area at Permissive and recording a deny, ask or floor rule that matched. Removing is smaller; the owner decides (FU1).
2. **`plan: idgaf` and `questions: idgaf` in `permissions.yaml` are read as Permissive and Delegate without a notice** (`normalizeLevels` in `policy.ts`). `/policy plan=idgaf` in `cn` is refused with a message, and an unknown Web level gets a notice, so the pattern exists (FU2).
3. **The Loop's top autonomy level is still called "IDGAF"** (`core/util/loopMode.ts`), and means Questions at Delegate. The label shows in the `cn` inbox Level row; the value is stored in `LoopState.autonomy` and accepted by `cn serve` as `loopAutonomy`. A label-only rename touches three code lines and the docs; renaming the value needs a map on restore and an alias on the API (FU3).
4. **The IDGAF chip says "IDGAF" when no safety check is on at a level below IDGAF.** Only its tooltip is right (FU4).
5. **`--auto` sets Context use, Tool use and File edits to IDGAF but not a Web level the person set**, and it turns off switches the person turned back on in the file (`effectiveLevels`, `approvalExtras` in `extensions/cli/src/permissions/policyLevels.ts`) (FU5).
6. **`--resume` prints the "not carried over" line when the saved file is itself at IDGAF** (`noteResumedSession`). The comment says so; the sentence misleads in that case (FU6).
7. **Deny and ask rules that come with the workspace are unread at IDGAF too.** The engine drops every source. The design says "the person's rules". Workspace allow rules are already removed before the merge (FU7).
8. **A heads-up window at IDGAF now covers every allowed call**, because `propose()` no longer has an override to filter on. Read only, not reproduced (FU8).
9. **About twenty existing rows describe the IDGAF of before #1077 or of #1077.** Section 9 lists them (FU9).

Checked and found in order: a changed MCP tool definition asks at IDGAF while `approve-mcp-tools` is on, and the preset turns that switch off. It does have a switch.

## 4. MCP, after #1084 and #1100

1. **Environment and header values still reach the settings page.** `mcpStatusForWebview.ts` removes the API key, the OAuth client secret and the proxy settings, and keeps `env` and `requestOptions.headers` because "Copy to..." reads them from the status (`draftFromStatus` in `McpServerCard.tsx`). `mcp/getDraft` already returns a saved server as a draft with credentials as held markers, so the status can carry names only (FU10).
2. **A running server has no log.** Its stderr is kept as the first and last 4 KiB (`stdioOutput.ts`) and shown on a failed start and, since #1100, when it stops. MCPW19 already plans a ring buffer; a core message and a panel on the server card are missing (FU11, FU12).
3. **A server that stops is reported and not started again** (FU13). Limits that make a restart safe: a cap on attempts, a growing delay, never after a deliberate disconnect or disable, never when the launch definition or the pins changed.
4. **Per-tool off has two homes.** The editors keep it in browser storage (`ui.toolSettings`), keyed by the model-facing name; `cn` uses its allow, ask and exclude lists. TR3 already plans a per-server tool list (FU14).
5. **Result types.** An `image` or `resource_link` item becomes "unsupported item"; `structuredContent` is ignored; a blob resource pushes an error item and then a second item whose content is `undefined` (`core/tools/callTool.ts`). TR28 covers the first two (FU15).
6. **Browse does nothing in JetBrains.** `pickFolder` has no handler under `extensions/intellij` (FU16).
7. **`cn` ignores `envDefaults: false`, `mcpEnvPassthrough`, `toolTimeout`, `connectionTimeout` and the list-changed notifications** (FU17).
8. **On Windows the environment can hold `HTTPS_PROXY` and `https_proxy` together**, and the certificate check compares names with case (`stdioEnv.ts`). Partly true, not reproduced (FU18).
9. **A late close event** from an old transport would reach the new attempt's handler, because the handler is set on the shared client. Not reproduced (FU19).

Rows whose State is behind the code: MCPW3, MCPW19, MCPW20, MCPW21, MCPW27 (updated in this change); MCPW4 to MCPW8 and MCPW22 still say Planned although the dialog and its messages exist since #1041, and were not checked row by row.

## 5. The terminal agent

1. **`cn` sends `max_tokens` as configured.** Core fits it: the model's published output limit, the room left in the window, a whole number, and a ceiling the thinking raise cannot pass (`fitRequestMaxTokens`). `fitCompiledRequest` takes a prompt count and does not tokenize, and `cn` already counts the prompt in `validateContextLength` (FU20).
2. **`cn` can drop the newest messages without saying so.** Checked twice. `validateContextLength` (`extensions/cli/src/util/tokenizer.ts`) reserves the whole configured `maxTokens` for the reply. When the request does not fit, `processStreamingResponse` calls `pruneLastMessage` (`extensions/cli/src/compaction.ts`) in a loop, and that function removes one or two items from the **end** of the history. Nothing in the loop logs or tells the person. A large `maxTokens` against a small window is enough to trigger it: 32,000 of 40,000 leaves room for very little history. When only one item is left and it still does not fit, the existing error is thrown. An offline test: a 1,000-token window, `maxTokens` 900, history `[user1, assistant1, user2]`, a recording `llmApi`; assert whether `user2` is in the request (FU21, FU22).
3. **A connection that drops mid-reply loses the streamed tool calls.** The editors answer each with `interruptedToolCallResult`; `cn` rethrows and the calls are discarded. Whether the partial text is kept was not established (FU23).
4. **No "which host and port" error and no small-window notice in `cn`** (FU24).
5. **The cut-off message quotes the configured cap**, which differs from the sent one once FU20 lands (FU25).
6. **The thinking raise has no ceiling on the `cn` path.** The adapters do raise `max_tokens` above the thinking budget; `cn` passes no ceiling (FU26).
7. **`stream/streamChatResponse.ts` is 1,026 lines** under a file-level `max-lines` disable; the limit is 500 (FU27).

## 6. Models and providers, after #1099

1. **What Bedrock Mantle learns stays in the adapter**: a module-level map keyed by region and model. A restart or the separate `cn` process pays the refusal again, a custom `apiBase` shares what the default endpoint learned, and core never hears of the learned output maximum, so the chat log shows the cap from before it was lowered. `onFieldFallback` is an existing adapter-to-core subscription to copy. `rememberLearned` in `core/llm/learnedLimits.ts` replaces the stored facts where it should merge. Nothing is persisted, by a recorded decision for refused fields; a limit is a different kind of fact (FU28 to FU31).
2. **Stop reasons still dropped**: Cohere (`message-end` is ignored), Ollama (`done_reason` is typed and unused), WatsonX (read, not put on the usage). For nine other core-only providers the repository shows no stop reason in their responses (FU32).
3. **Two leftovers of #1099**: `chatDebugLog.ts` compares stop reasons with case, and two places in `core/llm/index.ts` test `contextLengthSource === "unknown"` without the Ollama and Msty exemption of `windowIsStandIn` (FU33).
4. **Gemini's `MALFORMED_FUNCTION_CALL`, `LANGUAGE` and `OTHER` are reported as a clean stop** (FU34).
5. **A fractional `maxTokens` is legal in the schema** (`z.number()`), and the `complete` and `streamComplete` paths skip the fitting that floors it (FU35).
6. **Only Mantle's refusal of a too-large output cap is on record.** The repository holds five prompt-too-long texts and one output-cap text, so a generic parser has one sample (FU36).
7. **`_credentialChain` in `core/llm/llms/Bedrock.ts` has no return type**, which is what broke #1086 after an AWS SDK bump (FU37).

## 7. Dependencies

Open alerts on 2026-12-02: 162 (7 critical, 92 high, 58 medium, 5 low).

| Manifest                                     | Open |
| -------------------------------------------- | ---- |
| `extensions/intellij/settings.gradle.kts`    | 85   |
| `core/package-lock.json`                     | 27   |
| `extensions/vscode/package-lock.json`        | 25   |
| `binary/package-lock.json`                   | 18   |
| `extensions/cli/package-lock.json`           | 3    |
| `gui/package-lock.json`                      | 3    |
| `packages/openai-adapters/package-lock.json` | 1    |

- **Critical**: `cross-spawn` in four lockfiles (cleared by #1102 when it merges), `netty-handler`, and `bcprov-jdk18on` twice.
- **High, npm**: `minimatch` in four lockfiles (cleared by #1102); `tar` in core and VS Code; `ws` in core and openai-adapters. No pull request exists for `tar` or `ws` (FU38, FU39).
- **`binary` still shows 15 open `tar` alerts** although its lockfile has been on 8.0.2 since #1097. They may only lag (FU40).
- **High, Gradle**: jackson, netty, bouncycastle, guava, protobuf-java, xstream, jsoup, lz4-java. The build file constrains these for the integration-test classpath only, and the alerts name versions below those constraints, so they come from a classpath the constraints do not cover. The build files do not show which; `dependencyInsight` would (FU41).
- **#1086** fails on two things: the type error of section 6.7, and `npm ci` in `extensions/vscode` reporting `@types/node` and `undici-types` missing from the lockfile. It also moves `vectordb` from 0.4.20 to 0.21.2 as a "minor" (FU37, FU42).
- **No job loads `binary/utils/ripgrep.js`.** `binary-checks` runs `tsc --noEmit` only, so `require("tar")` with tar 8 has not run in CI. The package does ship a `require` build (FU43).
- **Lockfiles drift without a check.** `extensions/vscode/package-lock.json` says version 2.38.9 while `package.json` says 2.38.15, and the GUI and `cn` lockfiles held a stale copy of core's dependency ranges until #1102 (FU44, FU45).

## 8. Docs

Found while rewriting the IDGAF pages for #1083, and left because they are not about IDGAF:

- The `builtin` table in `docs/reference/permissions-yaml.mdx` lists 12 of the 20 ids in `BUILTIN_RULES`. Missing: `check-shell-commands`, `steer-repeated-calls`, `apply-rules`, `hold-plan-mode`, `ask-odd-paths`, `refuse-unsafe-urls`, `approve-mcp-tools`, `ask-runtime-writes` (FU46; DOC5 names 12).
- The `/policy` sample in `docs/cli/slash-commands.mdx` has no Web line and an older Plan edits sentence (FU47).
- Three single sentences are wrong: "one of three things" over four bullets (`docs/cli/reference.mdx`), "the rest has no switch" (`command-checks.mdx`; `ask-odd-paths` is a switch), and a held call "becomes a question in the inbox" where at Questions Delegate it is refused (`loop-mode.mdx`) (FU48).
- What Plan mode does in `cn` with `hold-plan-mode` off is not written down, and was not traced past the engine (FU49).
- `docs/reference/json-reference.mdx` lists `caBundlePath` and none of the other keys of #1084 (FU50).

Checked and right: the MCP tool-changes page on pinning at first call.

## 9. Rows that describe an IDGAF that no longer exists

To correct in the change that merges #1083, or right after it (FU9). "Before" is what the row says today.

| Row                                  | Before                                                                         | After #1083                                                           |
| ------------------------------------ | ------------------------------------------------------------------------------ | --------------------------------------------------------------------- |
| PS6                                  | IDGAF "runs and records"; a matrix asserts `idgafOverride`                     | rules are not read, checks follow their switches, nothing is recorded |
| PS11                                 | the IDGAF delay shows a call that "runs only because of IDGAF"                 | no override exists; see FU8                                           |
| PS12                                 | decisions keyed on `source === "idgaf"` "instead of the override record"       | there is no override record                                           |
| PS13                                 | "nothing records that a lower level would have asked"                          | by design; close, or fold into FU1                                    |
| B99, B100                            | "IDGAF records instead of asking or refusing"; `wouldHave[]`                   | depends on FU1                                                        |
| B19a                                 | "The top level is IDGAF on every area"                                         | four areas                                                            |
| B89                                  | a hidden command "is refused at IDGAF"                                         | it follows its switch                                                 |
| B31, and its Open decision           | "asks at YOLO"                                                                 | `ask-runtime-writes` is a switch, off by default since #1077          |
| B91, B92, RF7, RF9, RF10, SES1, SES8 | Questions "at IDGAF"                                                           | Questions at Delegate                                                 |
| H2                                   | "session-only YOLO"                                                            | saved like any preset; `--auto` and `--policy` last for the run       |
| UJ20                                 | one confirmation per session, previous levels restored                         | IDGAF is saved (`/policy idgaf --yes`)                                |
| DS16, CO6, CO10                      | wording                                                                        | "rules not read, checks apply"                                        |
| Vocabulary table, Locks              | "no rule, repository, model, sandbox or level turns one into a yes; no switch" | the locks have switches, and `floor:` is not read at IDGAF            |
| Vocabulary table, levels             | "the five levels"                                                              | Delegate is a sixth, on Questions only                                |

## 10. Decisions for the owner

1. Remove the "would have objected" record, or produce it again (FU1)?
2. Should a heads-up window at IDGAF cover every allowed call (FU8)?
3. What is the Loop's top autonomy level called (FU3)?
4. What does the chip say when only the switches are off (FU4)?
5. Does `--auto` override a Web level and switches the person set (FU5)?
6. Are a workspace's deny and ask rules "the person's rules" at IDGAF (FU7)?
7. Should a stopped MCP server be started again, and with what limits (FU13)?
8. Where does the per-tool off switch live, and are the browser-stored choices carried over (FU14)?
9. When `cn` cannot fit the history: reserve less for the reply, or refuse with an error (FU21)?
10. Are learned limits written to disk (FU28)?
11. What does Gemini's `MALFORMED_FUNCTION_CALL` map to (FU34)?
12. Is a fractional `maxTokens` an error in the schema, or rounded down (FU35)?

## 11. Review findings of 2026-12-02

Three independent reviews of the pull requests found the defects below. Each was read again on the branch named, with `git show origin/<branch>:<path>`, before it was written down. "Confirmed by reading" means the code says it; nothing was run. Other defects of the same reviews are being fixed on separate branches and have no row here.

- FU52, #1108 (`fix/cn-prune-keeps-your-message`), `extensions/cli/src/stream/streamChatResponse.ts` and `pruneToFit.ts`: the notice for items left out is sent inside `processStreamingResponse`, once per request; `pruneToFit` stops when the next prune step would reach the person's message, whether or not a cut of one item would fit. Confirmed by reading.
- FU53, #1099 (`fix/stop-reasons-and-windows`), `packages/openai-adapters/src/apis/Gemini.ts` and `util/gemini-types.ts`: `MAX_TOKENS` maps to "length" with no regard for a function call, and nothing reads `promptFeedback.blockReason`. Confirmed by reading. That the empty turn after a tool result is retried once was taken from the review and not traced: suspected.
- FU54, #1099 and #1116, `core/llm/index.ts` (`this.providerName`) and `gui/src/redux/thunks/streamNormalInput.ts` (`underlyingProviderName`): two different names for the same call. Confirmed by reading.
- FU55, #1084 (`feat/mcp-env-and-detect`), `core/context/mcp/stdioEnv.ts` and `envDefaults.ts`: first bundle only, relative path unchanged, `SSL_CERT_DIR` in the default names, no `~` in `readEnvFile`. Confirmed by reading.
- FU56, #1100 and #1117 (`fix/mcp-env-case-and-late-close`), `core/context/mcp/MCPConnection.ts` (`env.PATH`) and `stdioSystemCa.ts` (`env.NODE_OPTIONS`): both case-sensitive, confirmed by reading; the branch name suggests it may cover part of this, so compare before starting. That a node child behind an `npx.cmd` shim survives the close is suspected: the SDK's close was not read.
- FU57, #1100, `core/context/mcp/MCPConnection.ts`: after a SIGKILL the transport clears on the process "close" event, and an immediate retry can meet "Already connected to a transport". Suspected: not run, and the SDK's close was not read.
- FU58, #1098 (`fix/empty-reply-parity`), `extensions/cli/src/stream/emptyReply.ts`: `retryEmptyReply` sends `emptyReplyMessage` for any empty reply that is not skipped and not an output-limit stop, so also for a first reply and a reasoning-only reply. Confirmed by reading; whether it is intended is the owner's question.
- FU59, #1101 (`fix/cn-stall-and-mcp-remote`), `extensions/cli/src/loop/loopWorker.ts`, `loopWave.ts` and `commands/serve.messages.ts`: a thrown `StreamStalledError` is handled as any error: the Loop item fails and its patch is dropped; `cn serve` stops a running loop and writes "Error: ..." into the history. Confirmed by reading; whether a failed item is tried again was not traced.
