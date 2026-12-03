## New

- Local MCP servers can be given some of your environment variables (`envPassthrough`), a `.env` file (`envFile`) and their own certificate settings (`requestOptions.caBundlePath`, `useSystemCa`). The server dialog edits all of them and lists what the server gets.
- The server dialog can find a server in a project folder, from its server definitions, `pyproject.toml` or `package.json`.
- A `mcpEnvPassthrough` list in `config.yaml` changes which standard variables your own local servers get, and `envDefaults: false` turns them off for one server.
- A failed MCP server test offers a fix when the output points to one, and the dialog's Advanced settings are grouped.
- Settings > MCP servers edits the standard variable list, so it needs no YAML.
- A server that changes its prompts or resources is listed again, with a notice of what changed.
- A successful server test says about how many tokens its tools add to a request.

## Behaviour changes

- Your own local MCP servers are now given your proxy, certificate, locale and cache variables when they are set. Servers that came with a workspace are not.
- A test of an `npx`, `uvx`, `pnpx` or `bunx` server waits 90 seconds unless you set a timeout.

## Fixes

- Notices on an MCP server card are shown as text, so a name a server chose is never read as HTML.
- Changing a server's environment, working folder or certificate settings starts it again.
- A local server written with only `command:` now shows its error output when it fails to start. It was shown only when the config also said `type: stdio`.
- watsonx no longer sends `version=undefined` when no API version is set.
