import { describe, expect, it } from "vitest";
import { SIGNING_FAILURE_NOTE, signingFailureNote } from "./signingFailureNote";

describe("signingFailureNote", () => {
  it("answers a gpg signing failure", () => {
    expect(
      signingFailureNote(
        "error: gpg failed to sign the data\nfatal: failed to write commit object",
      ),
    ).toBe(SIGNING_FAILURE_NOTE);
  });

  it("answers a wrong PIN", () => {
    expect(signingFailureNote("gpg: signing failed: Bad PIN")).toBe(
      SIGNING_FAILURE_NOTE,
    );
  });

  it("says nothing about other output", () => {
    expect(signingFailureNote("[main abc123] fix typo")).toBeUndefined();
    expect(signingFailureNote("Bad PINs are counted")).toBeUndefined();
  });
});
