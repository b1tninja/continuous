import { describe, expect, it } from "vitest";
import { isUserPublishedHost } from "./publishHosts";
import { testToolCall } from "./testToolCall";

const fetchTrusting = (url: string, trusted: string[]) =>
  testToolCall({
    tool: "fetch_url_content",
    args: { url },
    levels: {
      context: "automatic",
      tools: "automatic",
      edits: "automatic",
      plan: "automatic",
      questions: "automatic",
    },
    sources: { user: { auto: { environment: { trustedDomains: trusted } } } },
    cwd: "/home/dev/shop",
    shell: "bash",
  } as never);

describe("user-published hosts (WB11)", () => {
  it.each([
    "huggingface.co",
    "cdn-lfs.huggingface.co",
    "raw.githubusercontent.com",
    "gist.githubusercontent.com",
    "gist.github.com",
    "pastebin.com",
    "alice.github.io",
    "bucket.s3.us-east-1.amazonaws.com",
    "storage.googleapis.com",
    "acct.blob.core.windows.net",
    "pub-1.r2.dev",
    "HuggingFace.co.",
  ])("names %s", (host) => {
    expect(isUserPublishedHost(host)).toBe(true);
  });

  it.each([
    "github.com",
    "docs.github.com",
    "docs.example.com",
    "nothuggingface.co",
    "huggingface.co.evil.test",
    "example.com",
    "github.io.evil.test",
  ])("does not name %s", (host) => {
    expect(isUserPublishedHost(host)).toBe(false);
  });

  it("never lets a trusted domain settle a GET to such a host", () => {
    for (const [url, trusted] of [
      ["https://huggingface.co/org/model/raw/main/README.md", "huggingface.co"],
      [
        "https://raw.githubusercontent.com/o/r/main/a.md",
        "githubusercontent.com",
      ],
      ["https://alice.github.io/docs", "github.io"],
      ["https://alice.github.io/docs", "alice.github.io"],
    ]) {
      expect(fetchTrusting(url, [trusted]).source, url).not.toBe(
        "trusted-host",
      );
    }
  });

  it("still settles a trusted host that is not on the list", () => {
    expect(
      fetchTrusting("https://docs.example.com/a", ["docs.example.com"]).source,
    ).toBe("trusted-host");
  });
});
