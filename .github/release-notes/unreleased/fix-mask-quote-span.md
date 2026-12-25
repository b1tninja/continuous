## New

- A switch, "Never hide part of a command in an approval" (`show-whole-command`), on by default. On, every command is shown and a secret that contains a separator character may be partly visible. Off, secrets are masked whole, as before, and part of a command can be hidden.

## Fixes

- Secret masking no longer hides a command. In approval cards, argument views and the audit trail, a mask now stops at anything a shell may read as the start of another command (`;`, `&&`, `|`, a new line, `$(...)`, backticks, a redirect), even between two quotes or after a header, password or private key.
- A `Cookie` header with several cookies separated by `; ` is now masked whole.

## Behaviour changes

- Where quoting is ambiguous between shells, the text is shown. For example, part of a single-quoted password that contains `&` or `|` stays visible, because `cmd` does not treat single quotes as quotes.
- A private key written on one line is masked whole.
