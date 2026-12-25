## Behaviour changes

- Fetched web pages and web search results now reach the model between random "untrusted" markers with a note that the text is data, not instructions, in the editor and in `cn`. This is on by default and costs about 150 tokens for each call. Turn it off with `web.spotlight: false` in your own `config.yaml`, or in Settings > Permissions > Protections > Web results.
- `experimental.spotlightUntrusted` is no longer read, and `web.spotlight: false` set by an assistant or project configuration is ignored with a notice.

## Fixes

- `cn` no longer cuts off the closing untrusted marker of a long fetched page.
