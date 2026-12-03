## Fixes

- A request error that merely contains the digits 529 (a token count, for example) is no longer treated as an overloaded provider and retried three times.
- A history call that the extension never answers (loading, saving or listing sessions) now ends with an error after 60 seconds, not a panel that waits forever.
