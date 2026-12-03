import { describe, expect, it } from "vitest";

import WatsonX from "./WatsonX";

function make(apiVersion?: string) {
  return new WatsonX({
    model: "ibm/granite",
    apiBase: "https://example.test",
    env: {},
    apiVersion,
  } as any);
}

describe("WatsonX API version", () => {
  it("does not send version=undefined when no API version is set", () => {
    const url = make()._getEndpoint("generation");
    expect(url).not.toContain("undefined");
    expect(url).not.toContain("version=");
    expect(url).toBe("https://example.test//ml/v1/text/generation_stream");
  });

  it("sends the API version the person set", () => {
    expect(make("2023-05-29")._getEndpoint("generation")).toBe(
      "https://example.test//ml/v1/text/generation_stream?version=2023-05-29",
    );
  });
});
