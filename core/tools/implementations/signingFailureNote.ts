/**
 * A signing failure is not retried in variations. A hardware key counts wrong
 * PINs and locks after a few, so a model that tries again (another flag, another
 * command, `--no-gpg-sign` aside) can use up the attempts the person has left.
 * A result that says the signature failed gets one line saying to stop and ask.
 */

const SIGNING_FAILURE = /gpg failed to sign the data|\bBad PIN\b/i;

export const SIGNING_FAILURE_NOTE =
  "[Signing failed. A hardware key counts wrong PINs and locks after a few, so do not try again in another form. Stop and ask the person to unlock or check the key.]";

/** The line to add to a command's output, or undefined when it is not a signing failure. */
export function signingFailureNote(output: string): string | undefined {
  return SIGNING_FAILURE.test(output) ? SIGNING_FAILURE_NOTE : undefined;
}
