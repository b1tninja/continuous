## Behaviour changes

- When a command fails because a commit could not be signed (`gpg failed to sign the data` or `Bad PIN`), the result now tells the model to stop and ask you instead of trying again, because a hardware key counts wrong PINs and can lock.

## Fixes

- The usage log now records an edit that failed as failed. Before, edits that errored were logged as successful.
- A command to another shell is no longer flagged as a PowerShell mistake. Text after `wsl` or `cmd /c`, such as `wsl -d Ubuntu -- chmod +x a.sh`, is read as that shell's. A mistake that PowerShell itself reads in the same line, such as `2>/dev/null`, is still caught.
