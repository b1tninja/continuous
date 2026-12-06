## New

- `environment.detail` (`off`, `minimal`, `standard`, `full`) in your config.yaml, `continuous.environment.detail` in VS Code and `--env-detail` in the terminal agent choose how much the model is told about your machine and folder. The VS Code setting starts at `unspecified`, which leaves it to your config.yaml, and without that `standard`. An assistant's or a project's config may only lower the level.
- Turning it off: `off`, or the environment variable `CONTINUOUS_ENV_DISCLOSURE=legacy` (which wins over every setting), sends the environment text from before this release, byte for byte, and reads nothing for it.
- `continuous doctor env` prints what is sent and why: whether the disclosure is on, at which level and from which setting (`--json`, `--surface`, `--detail`), with no network call.

## Behaviour changes

- One renderer now writes what both the editor and the terminal agent tell the model about the machine and folder, from one snapshot read when a session starts and saved with it, so a resumed session sends the same bytes. The system message carries only the platform (no folder, no git answer); the terminal tool names the shell that really runs the command (and no folder); the folder, today's date (your local day, not UTC) and the git facts go in a fenced block in the first message, with your home folder shown as `~`. Your account name, the host name, your git identity and network addresses are never sent.
- The editor's terminal tool no longer says "optimized for win32 and x64 and shell powershell.exe": it carries the same shell sentence as the terminal agent, and the shell is fixed for the session, so a change to `continuous.terminal.shell` takes effect in the next session. A remote window says the shell is not known there. Its advice for filtering long output now follows that shell, so bash in WSL is told `tail`, not `Select-Object`.
- A session resumed in another folder (the terminal agent's working folder, the editor's workspace folders) keeps the text it started with and gets one notice on the next message with the folder and git facts read again for the folder it goes on in. A session resumed after the terminal shell setting changed runs its commands in the shell set now and is told so in the same way.
- A subagent is told what its parent was told. A Loop worker, which runs in its own copy of the repository, gets only the shell sentence, not the parent's folder and git facts.
- A session that runs past midnight, or is resumed on a later day, gets one "Today's date is now ..." notice on the newest message.
- Prompt cache, once more: these change the tools and system text, so the first request after upgrading writes the cache once.
