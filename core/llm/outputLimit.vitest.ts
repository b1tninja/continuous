import { describe, expect, test } from "vitest";
import {
  LOCAL_MAX_OUTPUT_TOKENS,
  localOutputLimit,
  runawayOutputLimit,
  unsentOutputAllowance,
} from "./outputLimit.js";

const LOCAL = "http://127.0.0.1:8080/v1";

describe("localOutputLimit", () => {
  test("a local model with no configured limit gets the room that is left", () => {
    expect(
      localOutputLimit({ apiBase: LOCAL, outputTokensAvailable: 50_000 }),
    ).toBe(50_000);
  });

  test("the 4096 fallback counts as not configured", () => {
    expect(
      localOutputLimit({
        apiBase: LOCAL,
        maxTokens: 4096,
        outputTokensAvailable: 50_000,
        maxTokensSource: "fallback",
      }),
    ).toBe(50_000);
  });

  test("a configured 4096 is a limit like any other", () => {
    for (const maxTokensSource of ["config", undefined]) {
      expect(
        localOutputLimit({
          apiBase: LOCAL,
          maxTokens: 4096,
          outputTokensAvailable: 50_000,
          maxTokensSource,
        }),
      ).toBeUndefined();
    }
    expect(
      runawayOutputLimit({
        apiBase: LOCAL,
        maxTokens: 4096,
        contextLength: 1_048_576,
        maxTokensSource: "config",
      }),
    ).toBe(4096);
    expect(
      runawayOutputLimit({
        apiBase: LOCAL,
        maxTokens: 4096,
        contextLength: 1_048_576,
        maxTokensSource: "fallback",
      }),
    ).toBe(LOCAL_MAX_OUTPUT_TOKENS);
  });

  test("the allowance for a reply that is sent no limit", () => {
    expect(unsentOutputAllowance(1_048_576)).toBe(LOCAL_MAX_OUTPUT_TOKENS);
    expect(unsentOutputAllowance(128_000)).toBe(32_000);
    expect(unsentOutputAllowance(undefined)).toBe(LOCAL_MAX_OUTPUT_TOKENS);
  });

  test("the ceiling still ends a runaway reply", () => {
    expect(
      localOutputLimit({ apiBase: LOCAL, outputTokensAvailable: 400_000 }),
    ).toBe(LOCAL_MAX_OUTPUT_TOKENS);
  });

  test("a nearly full context does not go below the default", () => {
    expect(
      localOutputLimit({ apiBase: LOCAL, outputTokensAvailable: 900 }),
    ).toBe(4096);
  });

  test("a limit the person configured stands", () => {
    expect(
      localOutputLimit({
        apiBase: LOCAL,
        maxTokens: 32_768,
        outputTokensAvailable: 400_000,
      }),
    ).toBeUndefined();
  });

  test("hosted providers keep their default", () => {
    expect(
      localOutputLimit({
        apiBase: "https://api.example.com/v1",
        outputTokensAvailable: 400_000,
      }),
    ).toBeUndefined();
    expect(
      localOutputLimit({ outputTokensAvailable: 400_000 }),
    ).toBeUndefined();
  });

  test("a server that decides its own limit is sent none", () => {
    expect(
      localOutputLimit({
        apiBase: LOCAL,
        outputTokensAvailable: 50_000,
        maxTokensSource: "none",
      }),
    ).toBeUndefined();
    // A limit for this one request is still a limit to fit
    expect(
      localOutputLimit({
        apiBase: LOCAL,
        maxTokens: 4096,
        outputTokensAvailable: 50_000,
        maxTokensSource: "none",
      }),
    ).toBe(50_000);
    // The 4,096 fallback of a local server that is not OpenAI-compatible
    expect(
      localOutputLimit({
        apiBase: LOCAL,
        maxTokens: 4096,
        outputTokensAvailable: 50_000,
        maxTokensSource: "fallback",
      }),
    ).toBe(50_000);
  });
});
