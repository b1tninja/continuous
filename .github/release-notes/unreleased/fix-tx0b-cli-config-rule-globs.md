## Fixes

- The terminal agent no longer sends a config.yaml rule scoped by globs, regex or alwaysApply: false on every turn, the same as for rule files in .continue/rules. It prints a warning naming the rule and says to set alwaysApply: true to send it.
