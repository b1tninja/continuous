## Fixes

- Secret masking no longer hides a command. In approval cards, argument views and the audit trail, a mask now stops at anything a shell may read as the start of another command (`;`, `&&`, `|`, a new line, `$(...)`, backticks, a redirect), even between two quotes or after a header, password or private key.
- A `Cookie` header with several cookies separated by `; ` is now masked whole.

## Behaviour changes

- Where quoting is ambiguous between shells, the text is shown. For example, part of a single-quoted password that contains `&` or `|` stays visible, because `cmd` does not treat single quotes as quotes.
