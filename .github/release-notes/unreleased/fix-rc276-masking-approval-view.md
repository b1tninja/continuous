## Fixes

- A quote of the other kind inside a command no longer hides the rest of it from the approval card, the terminal view or the audit record.
- The Arguments view, its Copy button and the actions line write out hidden and bidirectional characters.
- An argument named only `key`, `keys`, `pwd`, `auth`, `session` or `cookie` is shown unless its value looks like a credential, and a boolean is never hidden.
- The Raw view hides a secret field's value when a comment or stray token sits before it.
