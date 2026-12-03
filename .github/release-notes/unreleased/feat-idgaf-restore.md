## New

- IDGAF is a level again, above Permissive, on Context use, Tool use, File edits and Web. It is Permissive that also does not read your deny, ask and floor rules. Safety switches that are on still apply. Plan edits and Questions do not offer it.
- The Rules view marks deny and ask rules that are not read because their area is at IDGAF.

## Behaviour changes

- The IDGAF preset sets that level and still turns the safety switches off. A saved `idgaf` or `yolo` level is read as IDGAF where the area offers it.
- In `cn`, the ask and exclude lists in `permissions.yaml`, `--ask` and `--exclude` are not read for a call whose area is at IDGAF, as in the editors. Plan mode keeps its own policies.
- The IDGAF notice and chip follow the level. With a safety check on they say that your rules are not read and that the checks still apply; with none on, that nothing stops a call. With no check on below the IDGAF level, the notice says so without calling it IDGAF.
- At Web IDGAF a refusal or an ask that is not one of your rules, such as the tainted-session ask, is kept.
- `/policy` in `cn` shows Custom, not IDGAF, when the IDGAF levels are set and a safety check is back on.
- The docs, settings text and the messages the agent is given describe IDGAF as it works: a level on four areas that leaves your rules unread, with safety checks that follow their own switches. Questions at its top level is called Delegate throughout.
