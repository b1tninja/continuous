## New

- Secret scanning of local files, logs and the audit trail now finds a signature, session value or code in a URL's query string: `sig` (a shared access signature), `signature`, `X-Amz-Signature`, `X-Goog-Signature`, `key`, `code`, `auth`, `jwt`, `sessionid` and `sid`. The value is replaced by `[REDACTED:query-credential:xxxx]` and the rest of the URL is kept. Prompts and tool results sent to a model are not checked by this rule yet.
