# Maintaining the fork

## Watching upstream (continuedev/continue)

Upstream is no longer maintained (see `plans/upstream-signals.md`), but it is not archived, and issues, advisories and the odd release can still appear. Nothing here writes to the repository: a person reads, then opens an issue or pull request by hand.

Sources, all read-only:

- Security advisories: `gh api repos/continuedev/continue/security-advisories` (an empty list on 2026-11-10) and <https://github.com/continuedev/continue/security/advisories>.
- Release and tag feeds: <https://github.com/continuedev/continue/releases.atom> and <https://github.com/continuedev/continue/tags.atom>.
- Releases: `gh api repos/continuedev/continue/releases --jq '.[0:3][] | .tag_name, .published_at'` (newest on 2026-11-10: `v2.1.0-vscode`, 2026-06-19).
- Archive status: `gh api repos/continuedev/continue --jq '.archived, .pushed_at'`.
- Our own dependencies: Dependabot alerts and the `dependency-review` job on this repository (`docs/supply-chain.md`). An upstream advisory about a dependency we share shows up there first.

Monthly checklist (first week of the month):

1. Run the commands above. Note anything new since the previous check.
2. For an advisory or a security-labelled release: find the fixed commits, check whether the code exists in this fork (`git log -S"<symbol>" origin/main`), and open an issue here with the result either way. Port a fix by rewriting it with a test, and credit the upstream commit or pull request in the message (Apache-2.0 section 4(c)).
3. If upstream was archived or published again, update "State of upstream" in `plans/upstream-signals.md`.
4. Review Dependabot pull requests older than 30 days.
5. Record the check date in the issue or pull request that resulted, or in the next release checklist when there is nothing to report.

Reporting a vulnerability in this fork is covered by `SECURITY.md`.

## The sandbox release gate

A release is gated by the Windows Sandbox matrix being green on the release candidate. CI alone is not enough: some failures show only on a clean Windows machine. Hosted runners cannot run Windows Sandbox, so the gate runs on the owner's machine and CI only checks the result it left behind (`plans/research/area-isolation-sandbox-gate.md` section 5).

What is in the repository:

- `tools/sandbox/gate-verify.mjs` reads a gate result (`release-gates/<tag>.json`) and fails unless the commit, tag and artifact hashes match, the guest and host builds, the tool pins and "networking disabled" are recorded, the guest build is not older than the oldest supported Windows 11 build, the run finished after the commit and within 14 days, and the summary agrees with the listed results.
- `tools/sandbox/expected.json` holds the waivers: test ids that may be `fail`, `skip` or `na`, each with a ticket, a reason and an expiry date. A test with any other non-pass status fails the gate, and an expired waiver fails it even if no test needs it.
- `tools/sandbox/gate-diff.mjs <old> <new>` prints the difference between two gate files (new failures, new waivers, test ids added or removed, pass count) for the release pull request, so a shrinking matrix is visible.

Not built yet: `tools/sandbox/gate.ps1` (downloads and hashes the artifacts, runs the matrix, writes the result) and the `gate-verify` job in `main.yaml` that `release` and `publish-marketplace` would need. Until they exist, the owner runs the verifier by hand before tagging.

The gate file is written on the owner's machine, so a person could fabricate it. It guards against a forgotten or stale gate, not against a hostile maintainer.

### What the gate does to the machine

The gate starts Windows Sandbox with an inline configuration (`wsb start`) and runs commands inside it with `wsb exec -r System`. Endpoint security products flag both: the LOLBAS project lists them as detection indicators. For that reason:

- Run the gate only on the owner's own machine, never on a shared or managed one.
- If security staff manage the machine, ask them to allow `WindowsSandbox.exe`, `wsb.exe` and `wsb exec` run as System for the user who runs the gate, and say what the gate does: it boots a clean, network-less guest, maps a read-only staging folder and a results folder, and stops the guest when it finishes.
