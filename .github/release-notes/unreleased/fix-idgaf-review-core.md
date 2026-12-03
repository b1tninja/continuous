## Fixes

- With Tool use at IDGAF and the Web level following it through `web.policy`, your deny and ask rules for web fetches are now read at the Web level that actually decides the call (and not read when Web itself is at IDGAF), so the Web setting you see is the one that applies.
- Saving permission settings from the panel no longer fails with "not a permission settings change" when your file has a Web level (VS Code and JetBrains).
- Choosing a preset in the panel now also removes a Web level left in the file, so Careful no longer leaves Web at IDGAF.
- A restored Loop whose saved Plan edits or Questions level was IDGAF now reads them as Permissive and Delegate, so it no longer asks you questions it should answer itself.
- A saved custom set that has IDGAF on Plan edits or Questions is kept (read as Permissive and Delegate, with a note) and no longer dropped as "not a complete set".
- With Web as the only area at IDGAF, `cn --resume` now tells you the session ran at IDGAF.
- The error for a bad decision-timer level now lists every level you can use, IDGAF included.
