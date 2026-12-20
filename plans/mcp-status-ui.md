# MCP server status: what the person sees

Status: design, 2026-12-20. Nothing here is built. The behaviour it shows (a call waits only on its own server, a brief reconnect changes nothing) is being built on `fix/tool-check-hang`; this note is the surface over it.

## 1. Why

A tool call sat on "Checking the tool call before it runs" for more than twelve minutes. Whatever the cause turns out to be, the person had no way to see that a server was connecting, reloading or gone, short of opening Settings and reading eight cards. Three things are missing:

- a glance: are my servers fine, without leaving the chat;
- a reason, where the wait is: this call is waiting for this server, for this long, and here is what ends it;
- a record: how often a server drops, how slow it is, and what it costs in the prompt, so a bad server can be found and turned off.

Rules this follows: show the real value or say "unspecified"; a form before a file; a failure message changes something or names what will; a level is data, so nothing here branches on IDGAF.

## 2. What exists today

- Settings > MCP servers: one card per server (`gui/src/pages/config/components/McpServerCard.tsx`) with a status dot, the tool, prompt and resource lists, errors and infos, Refresh, Sign in, and the warm-cache note for a tool held in the list.
- Core's states (`MCPConnectionStatus`): `disabled`, `connecting`, `connected`, `error`, `authenticating`, `not-connected`.
- A connected server that goes away is not reconnected: Refresh starts it again (`core/context/mcp/MCPConnection.ts`).
- Nothing in the chat says anything about a server. No numbers are kept.

## 3. The states, in the person's words

One vocabulary on every surface. The dot colour is never the only signal: each state has its words and its own shape.

| Shown as      | Shape               | Core state                             | Tools offered                              | A call to its tool                                     |
| ------------- | ------------------- | -------------------------------------- | ------------------------------------------ | ------------------------------------------------------ |
| Connected     | filled dot          | `connected`                            | its list                                   | runs                                                   |
| Connecting    | hollow dot, turning | `connecting`, first time               | none yet                                   | waits, bounded                                         |
| Reconnecting  | hollow dot, turning | lost, inside the grace period          | last known list, unchanged                 | waits, bounded                                         |
| Signing in    | key                 | `authenticating`                       | last known list, or none                   | waits for the person                                   |
| Needs sign-in | key, outlined       | `not-connected` on a protected server  | none                                       | answered: sign in first                                |
| Down          | triangle            | `error`, or lost past the grace period | held while the cache is warm, then removed | answered at once, naming the server and its last error |
| Off           | dash                | `disabled`                             | none                                       | not offered                                            |

"Reconnecting" is new. It is the state that makes a momentary drop invisible to the model: the list does not change, the request prefix does not change, and a reconnect that returns the same list is not an event. Only "Down" is trouble.

Each state carries one sentence and at most one action:

- Reconnecting: "Lost the connection 8 s ago. Trying again; its tools stay available for 52 s more." No action.
- Down: "Stopped answering at 14:02 (connection refused). Its 41 tools are not offered." Action: Reconnect.
- Needs sign-in: "Sign in to use its tools." Action: Sign in.
- Connecting, slow: "Connecting for 23 s (limit 60 s)." Action: Stop.

Every number in a sentence is core's, not a guess in the webview.

## 4. Surface one: the chip in the input toolbar

A small chip beside the model picker. It answers "are my servers fine" and nothing else.

- All connected: a plug and a count, `8`, in the toolbar's quiet colour. Tooltip: "8 MCP servers connected, 266 tools".
- Something in progress (connecting, reconnecting, signing in): the count as `7 of 8` with the turning shape. No colour change: a reconnect is not a warning.
- Something down or needing sign-in: `7 of 8` with the triangle, in the warning colour.
- No servers configured: no chip.
- Servers off are not counted in either number; the tooltip says "2 off".

It never animates for more than the state it shows, never steals focus, and never opens by itself. A screen reader hears a change once, politely: "MCP: ghidra is down".

## 5. Surface two: the popover (the minimal dialog)

Click the chip, or its keyboard shortcut from the command list. A popover anchored to the chip, not a modal: Escape or a click outside closes it, and the chat stays usable behind it.

```
MCP servers                                   7 of 8 connected
---------------------------------------------------------------
/!\ ghidra        Down since 14:02 · connection refused
                  41 tools not offered               [Reconnect]
 o  primarysource Reconnecting · 8 s
 *  fido          Connected · 12 tools · 180 ms
 *  openspecs     Connected · 5 tools · 95 ms
 *  w3c           Connected · 5 tools · 110 ms
    ... 3 more connected
---------------------------------------------------------------
266 tools offered · about 41k tokens of every request
                                              Open MCP settings
```

Rules:

- One row per server, trouble first, then in-progress, then connected by name. Off servers are a single line at the end, "2 off", that expands.
- At most six rows before "N more connected"; the list scrolls past that. A person with twenty servers sees the three that matter.
- A row is: shape, name, state and one fact, and one action only when one helps. For a connected server the fact is its tool count and its usual response time. Nothing else.
- One footer line of totals: tools offered, and what their definitions cost in every request. This is the number that tells a person a server is expensive; it is "unspecified" when the provider reports no token count and we have no estimate.
- A row's name opens that server's card in Settings.
- No configuration here. No toggles, no edit. The popover reads; Settings writes. The one exception is the action that ends the trouble in the row (Reconnect, Sign in, Stop).

## 6. Surface three: where the wait is

The place a person is looking when a call is stuck is the call, so the reason goes there.

- The activity line names the server: "Waiting for ghidra to reconnect · 12 s of 30 s". It replaces the catch-all "Checking the tool call before it runs" for this case.
- The tool call's card shows the same sentence while it waits, with Stop waiting. Stop answers the call now with the result the bound would give; it does not stop the turn.
- When the bound passes, the result the model reads names the server, its state and its last error, and says what is possible instead: another tool that is offered, or that the person must reconnect the server. It never says to send the same call again.
- A call to a server that is Down is answered at once with that result. It does not wait.
- A call to a built-in tool, or to a tool of a healthy server, shows nothing about any other server, because it does not depend on one.
- One notice in the chat, once per outage and not per call, when a server used in this conversation goes Down: "ghidra stopped answering. Its tools are not offered until it reconnects." with Reconnect. A server this conversation never called produces no notice; the chip is enough.

## 7. Surface four: Settings > MCP servers

The existing cards stay. Each gains a "Details" disclosure, closed by default, and the section gains a summary row.

### 7.1 Summary row

Above the cards: servers connected of configured, tools offered, the token cost of their definitions, and tools held in the list while the cache is warm. Each with the same words as the popover's footer.

### 7.2 Details, per server

**Connection**

| Shown           | Meaning                                                                                 |
| --------------- | --------------------------------------------------------------------------------------- |
| State, since    | the state from section 3 and when it began                                              |
| Connected for   | this connection's age                                                                   |
| Time to connect | the last successful connect, start to lists loaded                                      |
| Drops           | connections lost since the editor started, with the last three times                    |
| Last error      | text and time, scrubbed as errors are today                                             |
| Transport       | stdio, SSE or streamable HTTP, and the masked command or address the card already shows |

**Calls**, for this conversation and since the editor started, side by side

| Shown                | Meaning                                                     |
| -------------------- | ----------------------------------------------------------- |
| Calls                | how many ran                                                |
| Failed               | how many ended in an error, and the last error's first line |
| Waited on the server | calls that waited for a reconnect, and the longest wait     |
| Response time        | median and slowest; "unspecified" under five calls          |
| Most called          | the three tools called most, with counts                    |

**What it costs**

| Shown           | Meaning                                                                                                    |
| --------------- | ---------------------------------------------------------------------------------------------------------- |
| Tools offered   | of how many it lists; the rest are off or over the limit                                                   |
| Definition size | tokens its tool definitions add to every request, and its share of all tool definitions                    |
| List changes    | times its tool list changed since the editor started, and the last time: each one can end the prompt cache |
| Held while warm | tools kept in the list for the cache, as the card notes today                                              |
| Result size     | median and largest result returned, in characters                                                          |

A server that lists 200 tools, is called twice and changes its list every minute is now visible as exactly that.

### 7.3 Settings that the behaviour needs

Shown as form fields on the card with the real default written in, per server, each also settable for all servers:

- Connection time limit (exists: `connectionTimeout`).
- Keep tools through a drop for: the grace period. Default to be set by `fix/tool-check-hang`; shown as its number of seconds.
- A call waits for a reconnect for: the bound on a call's wait.
- Reconnect by itself: on or off. Off is today's behaviour.

A field left empty shows "unspecified, using 60 s" with the value in force, never a blank.

## 8. The numbers: where they come from

- Kept in core, per connection, in memory. Counters and a small ring of recent durations; no argument values, no result text, no tool output. Reset when the editor restarts. Nothing is written to disk and nothing leaves the machine.
- "This conversation" is keyed by session id, which the tool call already carries.
- Sent to the webview as a `health` object beside the existing status, through `mcpStatusForWebview`, so the same scrubbing applies to error text.
- A state change is sent at once. Counters are sent at most once a second, and only while the popover or the Settings section is open: a closed surface costs nothing.
- Definition size uses the token count the prompt-cache work already computes for the tool list when it has one, split by server; otherwise an estimate marked "about"; otherwise "unspecified".

## 9. The CLI

`cn` has no chip. The same vocabulary appears in three places: the status line shows `MCP 7/8` only when something is not connected; `/mcp` lists servers with the popover's rows and, per server, the Details as plain text; a call that waits prints the sentence from section 6.

## 10. Not in this design

- Editing a server from the popover.
- Charts. The numbers are few; a sentence carries each.
- History across restarts, or any telemetry.
- Per-tool statistics beyond the three most called.
- Health checks that call a server to measure it. Every number comes from traffic that happened anyway.

## 11. Order of work

1. States and sentences: one function from core's status plus the new reconnect facts to the vocabulary of section 3, shared by every surface. The chip and the popover with states only, no numbers. The activity line and the tool card naming the server. Depends on `fix/tool-check-hang` for Reconnecting and the bounded wait; until then the chip and popover work with today's six states.
2. Counters in core and the `health` object; the popover's fact per row and its footer; the Details disclosure.
3. The cost table (definition size, list changes) and the settings of 7.3.
4. The CLI.

## 12. For the owner to decide

1. Whether the chip is always shown or only when something is not connected. This note shows it always, quiet, because a count that is always there is how a person learns what normal is.
2. Whether servers reconnect by themselves by default. Today they do not. The whole "Reconnecting" state assumes they do.
3. The grace period's default, and whether a server that is called often gets a longer one.
4. Whether the chat notice of section 6 is wanted at all, or the tool card and the chip are enough.
5. Whether "this conversation" or "since the editor started" is the column shown first.
