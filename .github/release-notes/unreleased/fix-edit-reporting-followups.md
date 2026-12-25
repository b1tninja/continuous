## Fixes

- VS Code: when the model's stream fails part-way through a diff, the file is put back as it was, including lines the stream had removed. If you typed in the file meanwhile, your typing is kept and the model is told the file differs.
- VS Code: accepting part of a diff and rejecting the rest, block by block or with Accept All or Reject All, is reported to the model as partly applied. It was reported as a full success or a full rejection.
- VS Code: rejecting a diff while it streams is no longer reported as a failed apply on providers that throw when stopped.
- VS Code: a model error from an apply model that does not stream (mercury) now ends the edit with that error instead of leaving it running.
- VS Code: a Lemonade error during an edit is shown once, and the model is given its reason.
- JetBrains: an apply that fails before a diff opens is reported as failed instead of "Successfully edited".
- The result of a failed edit no longer assumes single_find_and_replace is switched on.
