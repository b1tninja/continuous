## New

- `cn`: `/mcp status` and a server's page in `/mcp` show the connect and tool-call time limits in effect with the setting each comes from, and which standard proxy, certificate, locale and cache variables a local server gets.

## Behaviour changes

- `cn`: `envDefaults: false` now keeps the standard variables from that server, and `mcpEnvPassthrough` in your own `config.yaml` now limits which of them any server gets. Both were ignored before.
- `cn`: `connectionTimeout` (20 seconds when not set) now covers listing a server's prompts and tools as well as connecting, as in the editor. A server that does not finish in that time is shown as failed, with the step it was on.
- `cn`: a server that keeps announcing that its tools or prompts changed is listed again at most once in two seconds, and a list that only changed its order changes nothing that is sent to the model.
- `cn`: changed prompts are named under Warnings on the server's page, with a warning for any that read like instructions to the model.

## Fixes

- `cn`: a call approved for one definition of an MCP tool could run against a changed one, after the server reconnected or announced a change while you looked at the approval card, and the new definition was then recorded as approved. Such a call is now not sent, and the change waits for your approval.
- `cn`: an MCP tool call or tool listing that timed out said only "Request timed out". It now names the server and what to do.
