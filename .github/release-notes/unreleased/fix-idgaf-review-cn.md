## Fixes

- In the terminal agent, `/policy idgaf` now asks before it turns every safety check off, even when your levels are already IDGAF. Any other change that switches a safety check off asks too.
- In the terminal agent, `/policy web=idgaf` (or any raise of the Web level to Permissive, Automatic or IDGAF) now asks first, as the other areas do. Web changes are now written to the audit trail, and the editor asks you to confirm a saved Web raise.
- Starting `cn` with `--policy idgaf` no longer saves its levels and its switched-off safety checks to `permissions.yaml` when you later run `/policy`. The flag still lasts only for that run, and `/policy` saves your own change on top of what the file held.
