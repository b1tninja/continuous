## Behaviour changes

- When a command fails because a commit could not be signed (`gpg failed to sign the data` or `Bad PIN`), the result now tells the model to stop and ask you instead of trying again, because a hardware key counts wrong PINs and can lock.

## Fixes

- The usage log now records an edit that failed as failed. Before, edits that errored were logged as successful.
