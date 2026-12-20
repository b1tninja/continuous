## Fixes

- The first click on a rule's toggle in the rules settings now turns the rule off. It used to do nothing, because the card showed the rule as on while the stored setting was still unset.
- A rule in config.yaml keeps its `regex` field, so a rule with a `regex` applies when a file's content matches, as the rules page describes.
- The CLI honours `rulesByMode` in config.yaml: in a mode switched off, the agent file, config rules and rules folders are left out of the system message.
- Skills are read from `.agents/skills` in the project, in both the IDE and the CLI, after `.continuous/skills` and before `.claude/skills`.
- The CLI lists skills sorted by name, without the stray commas between entries, so the tool description stays the same between runs and the prompt cache holds.
