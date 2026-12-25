## New

- A web search query the agent writes is now scanned for secrets and is not sent when it carries one. The new **Never send a secret in a web search or URL** switch (Settings, Permissions, Protections; `protect-web-queries`) is on by default and also covers the fetch URL scan.

## Behaviour changes

- The IDGAF preset turns the new switch off, so it now also sends a fetch URL that carries a key, which was refused before. Turn the switch back on to keep that refusal.
