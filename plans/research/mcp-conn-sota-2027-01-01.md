# MCP client connections and results, January 2027

Written 2027-01-01 for roadmap rows FU56, FU57, FU12, TR29, TR27 and TR28. Earlier notes: `plans/research/follow-ups-2026-12-02.md` and `plans/research/area-injection-tool-exposure-web.md`.

## Question and scope

How do the current MCP specification, its SDKs and leading coding agents handle six things: stopping a local server and its child processes, reconnecting after a crash, building a server's environment, keeping a tool list fresh, checking results against `outputSchema`, and dealing with large results and server logs? This note compares that with `core/context/mcp/` and the MCP code in `extensions/cli/`. Continuous uses `@modelcontextprotocol/sdk` 1.x for the handshake revisions and its own `ModernMcpClient` for HTTP servers on 2026-07-28.

## Sources

Each claim below names its source by key. Every source was read on 2027-01-01.

| Key | Source                                                                                                                                                                                                                                                                                                                                                                 | Read       |
| --- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------- |
| M1  | MCP specification, [versioning](https://modelcontextprotocol.io/specification/versioning)                                                                                                                                                                                                                                                                              | 2027-01-01 |
| M2  | MCP 2026-07-28, [stdio transport](https://modelcontextprotocol.io/specification/2026-07-28/basic/transports/stdio)                                                                                                                                                                                                                                                     | 2027-01-01 |
| M3  | MCP 2026-07-28, [caching](https://modelcontextprotocol.io/specification/2026-07-28/server/utilities/caching)                                                                                                                                                                                                                                                           | 2027-01-01 |
| M4  | MCP 2026-07-28, [tools](https://modelcontextprotocol.io/specification/2026-07-28/server/tools)                                                                                                                                                                                                                                                                         | 2027-01-01 |
| M5  | MCP 2026-07-28, [base protocol, JSON Schema usage](https://modelcontextprotocol.io/specification/2026-07-28/basic/index)                                                                                                                                                                                                                                               | 2027-01-01 |
| T1  | TypeScript SDK 2.x, [stdio.ts](https://github.com/modelcontextprotocol/typescript-sdk/blob/main/packages/client/src/client/stdio.ts)                                                                                                                                                                                                                                   | 2027-01-01 |
| T2  | TypeScript SDK 2.x, [client.ts](https://github.com/modelcontextprotocol/typescript-sdk/blob/main/packages/client/src/client/client.ts) and [responseCache.ts](https://github.com/modelcontextprotocol/typescript-sdk/blob/main/packages/client/src/client/responseCache.ts)                                                                                            | 2027-01-01 |
| T3  | TypeScript SDK 2.x, [dialects.ts](https://github.com/modelcontextprotocol/typescript-sdk/blob/main/packages/core-internal/src/validators/dialects.ts) and [ajvProvider.ts](https://github.com/modelcontextprotocol/typescript-sdk/blob/main/packages/core-internal/src/validators/ajvProvider.ts)                                                                      | 2027-01-01 |
| T4  | TypeScript SDK [issue 2023](https://github.com/modelcontextprotocol/typescript-sdk/issues/2023) (open) and [PR 3328](https://github.com/modelcontextprotocol/typescript-sdk/pull/3328) (open)                                                                                                                                                                          | 2027-01-01 |
| T5  | TypeScript SDK [issue 2612](https://github.com/modelcontextprotocol/typescript-sdk/issues/2612) (open) and [PR 1945](https://github.com/modelcontextprotocol/typescript-sdk/pull/1945)                                                                                                                                                                                 | 2027-01-01 |
| P1  | Python SDK, [client/stdio.py](https://github.com/modelcontextprotocol/python-sdk/blob/main/src/mcp/client/stdio.py) and [os/win32/utilities.py](https://github.com/modelcontextprotocol/python-sdk/blob/main/src/mcp/os/win32/utilities.py)                                                                                                                            | 2027-01-01 |
| P2  | Python SDK, [client/caching.py](https://github.com/modelcontextprotocol/python-sdk/blob/main/src/mcp/client/caching.py) and [client/session.py](https://github.com/modelcontextprotocol/python-sdk/blob/main/src/mcp/client/session.py)                                                                                                                                | 2027-01-01 |
| N1  | Node.js [child_process documentation](https://github.com/nodejs/node/blob/main/doc/api/child_process.md)                                                                                                                                                                                                                                                               | 2027-01-01 |
| C1  | Claude Code, [MCP documentation](https://code.claude.com/docs/en/mcp)                                                                                                                                                                                                                                                                                                  | 2027-01-01 |
| X1  | Codex, [stdio_server_launcher.rs](https://github.com/openai/codex/blob/main/codex-rs/rmcp-client/src/stdio_server_launcher.rs), [rmcp_client.rs](https://github.com/openai/codex/blob/main/codex-rs/rmcp-client/src/rmcp_client.rs) and [tool_list_changes.rs](https://github.com/openai/codex/blob/main/codex-rs/rmcp-client/src/tool_list_changes.rs)                | 2027-01-01 |
| X2  | Codex, [rmcp-client utils.rs](https://github.com/openai/codex/blob/main/codex-rs/rmcp-client/src/utils.rs)                                                                                                                                                                                                                                                             | 2027-01-01 |
| X3  | Codex, [output truncation](https://github.com/openai/codex/blob/main/codex-rs/utils/output-truncation/src/lib.rs), [models.json](https://github.com/openai/codex/blob/main/codex-rs/models-manager/models.json), [mcp_types.rs](https://github.com/openai/codex/blob/main/codex-rs/config/src/mcp_types.rs) and [PR 41421](https://github.com/openai/codex/pull/41421) | 2027-01-01 |
| G1  | Gemini CLI, [mcp-client.ts](https://github.com/google-gemini/gemini-cli/blob/main/packages/core/src/tools/mcp-client.ts)                                                                                                                                                                                                                                               | 2027-01-01 |
| G2  | Gemini CLI, [tool-executor.ts](https://github.com/google-gemini/gemini-cli/blob/main/packages/core/src/scheduler/tool-executor.ts), [fileUtils.ts](https://github.com/google-gemini/gemini-cli/blob/main/packages/core/src/utils/fileUtils.ts) and [config.ts](https://github.com/google-gemini/gemini-cli/blob/main/packages/core/src/config/config.ts)               | 2027-01-01 |
| O1  | OpenCode [PR 61254](https://github.com/anomalyco/opencode/pull/61254) (merged 2026-11-08) and [issue 56116](https://github.com/anomalyco/opencode/issues/56116)                                                                                                                                                                                                        | 2027-01-01 |
| O2  | OpenCode [tools documentation](https://opencode.ai/docs/tools/) and [issue 50363](https://github.com/anomalyco/opencode/issues/50363) (open)                                                                                                                                                                                                                           | 2027-01-01 |
| V1  | VS Code, [Manage and troubleshoot MCP servers](https://code.visualstudio.com/docs/agents/run/manage-mcp-servers)                                                                                                                                                                                                                                                       | 2027-01-01 |
| Z1  | ConnectorZone, [Where every MCP client writes its logs](https://connector.zone/guides/mcp-client-logs/) (third party, 2026-08-03)                                                                                                                                                                                                                                      | 2027-01-01 |

## State of the art

The current revision is 2026-07-28. It is stateless: each request carries its protocol version (M1).

### Stopping a local server

- The client should close stdin, wait, and then force the process to end. On Windows the specification names `TerminateProcess` or Job Objects (M2).
- The TypeScript SDK waits 2 s, sends SIGTERM, waits 2 s and sends SIGKILL, to the direct child only. A server behind `npx` or `uvx` can survive, and `onclose` never fires while a descendant holds the pipes (T1, T4). The proposed fix releases the pipes and ends the stderr stream, and leaves tree killing to the other issue (T4). OpenCode has an open report of the same orphans (O2).
- The Python SDK starts each server in its own process group or Windows Job Object. After 2 s it kills the whole tree, waits up to 2 s more, and closes the pipes even if something survived (P1).
- Codex does the same with process groups and Job Objects, gives 2 s between SIGTERM and SIGKILL, and makes sure short-lived runs finish that cleanup before they exit (X1).

### Reconnecting after a crash

- The specification says the client should restart a server that exited unexpectedly. In-flight requests are lost (M2).
- Claude Code leaves an exited stdio server failed in interactive sessions until the user reconnects. In `-p` and SDK sessions it restarts the server on the next call to one of its tools. Remote servers get five retries with backoff (C1).
- Codex has a separate shutdown before a retry, which waits until the old process has released its resources (X1). Gemini CLI marks the server disconnected (G1).

### Environment

- On Windows, when two names differ only in case, Node passes the one that sorts first (N1).
- The SDKs pass a short allowlist (T1, P1). TypeScript SDK 2.x lets the caller's value replace an inherited one on Windows whatever its case (T1). Codex does the same for every configured variable (X2).
- Gemini CLI passes the whole environment with secrets redacted and blocks dangerous overrides (G1).

### Freshness of the tool list

- `ttlMs` says how long a list may count as fresh. Zero, absent or negative means stale at once. The client should refetch on next access and should not poll. It may refetch early after an error such as method not found or invalid parameters, and may keep the stale list when a refetch fails. Each page has its own `ttlMs`, and a client that needs a consistent list refetches from the start (M3).
- `list_changed` notifications reach only clients that opened a `subscriptions/listen` stream, and they invalidate a fresh list at once (M3, M4).
- Both SDKs cap `ttlMs` at 24 hours and treat a missing value as 0 (T2, P2). The TypeScript SDK refetches and retries once after a header mismatch (T2).
- Claude Code holds a listen stream open for 2026-07-28 servers and keeps the previous list when a refresh fails (C1). Codex turns off its SDK's response cache and counts change notifications in transport order (X1).

### Checking results against `outputSchema`

- Servers must conform and clients should validate. The specification does not say what a client does on a mismatch. Structured content may be any JSON value (M4).
- The default dialect is 2020-12. Implementations must support it, should document others, and must report an unsupported dialect. They must not fetch a network `$ref` by default and should bound schema depth, size or validation time (M5).
- Both SDKs fail the call on a mismatch or on missing content. TypeScript 2.x supports 2020-12, 2019-09, draft-07 and draft-06 and refuses an uncompilable schema before sending (T2, T3). Python resolves only local references and lets callers turn validation off (P2).
- Strict checking has caused trouble: validating error results, and validating against a schema replaced during the call (T5).
- OpenCode stopped checking in November 2026. A Zoom tool deleted a meeting and returned no structured content, so the agent reported a failure for something that had happened. Another server returned one value its enum left out (O1).

### Large results

| Client      | Limit                                          | What happens above it                                                                                                                                                                           | Source |
| ----------- | ---------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| Claude Code | 50,000 characters, or 25,000 tokens by default | Saved to the session's `tool-results` folder and replaced by a reference. A server can raise one tool's limit up to 500,000 characters. Errors over about 11,000 keep the first and last 5,000. | C1     |
| Gemini CLI  | 40,000 characters, configurable                | Single-part MCP text is saved to a file. The first 20% and last 80% of the budget stay inline.                                                                                                  | G2     |
| Codex       | 10,000 tokens plus 20%                         | The middle is cut. Users can set a limit per tool. No spill file in the code read.                                                                                                              | X3     |
| OpenCode    | Not stated                                     | Large shell and web output goes to managed storage. Whether MCP results do is unverified.                                                                                                       | O2     |

### Server logs

- Servers may log anything to stderr. Clients may capture it and should not assume it means an error (M2).
- VS Code puts **Show Output** in each server's action menu (V1). A third-party guide says Cursor uses one shared **MCP Logs** channel; not verified against Cursor's own documentation (Z1).
- Claude Code shows failure detail in `/mcp` with credentials redacted (C1). Codex writes stderr to its info log (X1). Gemini CLI records it only in debug mode (G1).

## Comparison

| Area          | Continuous                                                                                                         | Assessment                                                                      |
| ------------- | ------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------- |
| Shutdown      | On Windows the SDK's kill ends the whole tree with `taskkill /T`. `cn` closes shim-started servers before exiting. | Matches the intent on Windows. POSIX still signals one process.                 |
| Reconnect     | One shared close; the client has let go when it returns. The editor retries three times. `cn` waits for the user.  | Close ordering matches Codex. `cn` matches Claude Code's interactive behaviour. |
| Environment   | One helper ignores case on Windows. The editor passes an allowlist, `cn` most of its environment.                  | Matches SDK 2.x and Codex, except that the editor's own PATH wins.              |
| Freshness     | Refetch on a turn or before a call, at most once a minute, stale list kept on failure.                             | Follows M3 and the decision recorded for TR29. No listen stream.                |
| Output schema | Validates and adds a notice.                                                                                       | Between the SDKs and OpenCode. Partial 2020-12 support.                         |
| Large results | 30,000 characters. `cn` saves the rest, masked, and pages it through `Recall`.                                     | Slightly tighter than the others. The editor has no spill file.                 |
| Logs          | Masked, bounded, per server, in the editor and in `cn`.                                                            | Comparable to VS Code.                                                          |

Deliberate differences:

- **A mismatch keeps the result.** The earlier design note proposed dropping it. The tool has already run, and the usual cause is one stray field (O1). Dropping the content, or failing the call, invites the model to repeat an action. The roadmap row asks only for a notice. A result with no structured content gets no notice, because the text is all there is.
- **An unusable schema is skipped.** The specification wants an error for an unsupported dialect and rejection for an unresolved external reference (M5). Refusing the tool would make it unusable, so the reason is logged once and the result passes unchecked. Nothing is ever fetched.
- **The cap stays at 30,000.** D-049 in `plans/decisions-2026-11-15.md` names 50,000, but `main` already ships 30,000 for both surfaces. Raising it is a separate decision. The cap covers the whole result, as in every client above, although TR27 says "per-item".
- **Successful results keep their head.** The rest follows in order through `Recall`, so a head-and-tail preview would only complicate paging. `Recall` is used because the CLI's `Read` takes no range.
- **The editor's PATH wins.** `MCPConnection` has always replaced a server's `PATH`. The same now applies to `Path` on Windows, where Node already preferred the uppercase spelling.

## Changes made because of the research

- Output validation keeps a mismatching result and adds a notice. The first version dropped the content (O1).
- New `core/context/mcp/mcpSchemaDialect.ts` reads schemas by dialect, rewrites 2020-12 tuples and dependencies for the draft-07 validator, accepts only local references, and bounds depth, size and expanded references (M5, T3). `uniqueItems` is skipped: 50,000 objects took 69 s in a local measurement. A schema that cannot be checked is logged once.
- `ttlMs` is capped at 24 hours (T2, P2), and a call rejected with -32601 or -32602 makes the list stale (M3).
- Long errors keep their start and end (C1).
- When a process will not close, the SDK's stderr stream is ended too (T4). `cn` now waits for servers behind `cmd.exe` to close before it exits (X1). A local probe showed that such a server outlived the host.
- Environment lookup prefers the spelling Node would pick (N1), and the names SDK 2.x adds are covered (T1).
- `/mcp log` accepts a line count, and the server's page in `/mcp` has **Show log** (V1).

## Left for later

- **Process groups and Job Objects.** Both need control over the spawn, which the SDK's transport does not give. On POSIX a wrapper's children can survive. On Windows, descendants survive if the direct child exits first or if `cn` is killed. A detached group also needs its own cleanup when the host crashes (T4).
- **A `subscriptions/listen` stream** for 2026-07-28 servers, and that revision over stdio. This is larger than TR29 and overlaps with moving to SDK 2.x.
- **Moving to TypeScript SDK 2.x.** `stdioClose.ts` and `mcpOutputCheck.ts` rely on private fields of 1.x and would have to be revisited. No dependencies could be added in this wave.
- **A native 2020-12 validator.** `ajv` is not a declared dependency. Until it is, `unevaluated*`, dynamic references, `minContains`/`maxContains` and siblings of `$ref` are not enforced.
- **Restarting a crashed server in `cn`,** at least in headless runs (M2, C1). This is a product decision beyond FU57.
- **Letting a server's own PATH win in the editor.** It changes long-standing behaviour and needs an owner decision.
- **Configurable or per-tool result caps, and a spill file in the editor.** These need config schema and editor work. TR27 asked for the CLI only.
- **Showing user-only content.** `main` drops items whose audience is only the user. TR28 mentions showing them, which needs a display path that keeps them from the model.
