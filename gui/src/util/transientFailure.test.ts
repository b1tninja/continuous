import { describe, expect, it } from "vitest";
import {
  describeRetries,
  formatWait,
  localServerFailureText,
  transientFailure,
} from "./transientFailure";

describe("transientFailure", () => {
  it("knows a rate limit, an overload and a lost connection", () => {
    expect(transientFailure(429, "Too Many Requests")?.kind).toBe("rate-limit");
    expect(transientFailure(503, "Service Unavailable")?.kind).toBe(
      "overloaded",
    );
    expect(
      transientFailure(
        undefined,
        "The connection closed before the response arrived (tried 1 times). (Request timed out.)",
      )?.kind,
    ).toBe("connection");
  });

  it("uses the wait the server asked for", () => {
    const f = transientFailure(
      undefined,
      "The server asked to wait 3600 s before trying again (rate limit or overload)",
    );
    expect(f).toMatchObject({ waitSeconds: 3600, waitFromServer: true });
  });

  it("reads what core's retries did, and says what could differ without asking for the same again", () => {
    const f = transientFailure(
      undefined,
      "Gave up after 5 attempts with 7 s of waits between them (last answer HTTP 429): HTTP 429 Too Many Requests from https://api.example.com/v1/messages",
    )!;
    expect(f).toMatchObject({
      kind: "rate-limit",
      attempts: 5,
      waitedSeconds: 7,
      lastStatus: 429,
    });
    const said = describeRetries(f);
    expect(said).toBe(
      "Continuous tried 5 times, waiting 7 s in all between tries; the last answer was HTTP 429. Waiting, another model, or more quota on the account may get a different answer.",
    );
    expect(said).not.toMatch(/try again|resubmit|same/i);

    const long = transientFailure(
      undefined,
      "The server asked to wait 3600 s before trying again (rate limit or overload), longer than Continuous waits on its own; 1 attempt made.",
    )!;
    expect(long).toMatchObject({ attempts: 1, waitSeconds: 3600 });
    expect(describeRetries(long)).toMatch(/^Continuous tried once\./);

    const dropped = transientFailure(
      undefined,
      "The connection closed before the response arrived (tried 3 times). The network, a proxy or the server dropped it each time.",
    )!;
    expect(describeRetries(dropped)).toBe("Continuous tried 3 times.");
  });

  it("says nothing of tries when the message does not count them", () => {
    expect(describeRetries(transientFailure(503, "Service Unavailable")!)).toBe(
      "Waiting or another model may get a different answer.",
    );
  });

  it("leaves other errors to the usual dialog", () => {
    expect(transientFailure(400, "invalid tool schema")).toBeUndefined();
    expect(transientFailure(401, "bad key")).toBeUndefined();
  });

  it("formats waits", () => {
    expect(formatWait(45)).toBe("45 s");
    expect(formatWait(180)).toBe("3 min");
    expect(formatWait(3900)).toBe("1 h 5 min");
  });
});

describe("localServerFailureText", () => {
  const CORE =
    "Could not reach Ollama at 192.168.1.50:11434. The connection was refused. Check that the server is running, that the port is right, and that it listens on this address.";

  it("keeps the sentence core wrote, and the dialog still offers to try again", () => {
    expect(localServerFailureText(CORE, null)).toBe(CORE);
    expect(transientFailure(undefined, CORE)?.kind).toBe("connection");
  });

  it("names the host and port of a local model when only the raw error arrived", () => {
    expect(
      localServerFailureText("fetch failed", {
        provider: "ollama",
        apiBase: "http://192.168.1.50:11434",
      }),
    ).toContain("Could not reach Ollama at 192.168.1.50:11434.");
    expect(
      localServerFailureText(
        "request to http://127.0.0.1:8080/completion failed, reason: connect ECONNREFUSED 127.0.0.1:8080",
        { provider: "llama.cpp", apiBase: "http://127.0.0.1:8080/" },
      ),
    ).toBe(
      "Could not reach llama.cpp at 127.0.0.1:8080. The connection was refused. Check that the server is running, that the port is right, and that it listens on this address.",
    );
    // No apiBase in the config: the provider's default address
    expect(
      localServerFailureText("fetch failed", { provider: "lmstudio" }),
    ).toContain("Could not reach LM Studio at 127.0.0.1:1234.");
  });

  it("says nothing for a hosted model or for another kind of error", () => {
    expect(
      localServerFailureText("fetch failed", {
        provider: "openai",
        apiBase: "https://api.openai.com/v1",
      }),
    ).toBeUndefined();
    expect(
      localServerFailureText("socket hang up", {
        provider: "ollama",
        apiBase: "http://127.0.0.1:11434",
      }),
    ).toBeUndefined();
    expect(localServerFailureText("fetch failed", undefined)).toBeUndefined();
  });
});
