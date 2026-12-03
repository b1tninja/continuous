import { describe, expect, test } from "vitest";
import {
  announcesNextStep,
  stopAllowsEmptyRetry,
  stopWasFiltered,
  stopWasOutputLimit,
} from "./turnEnd";

describe("announcesNextStep", () => {
  test("a reply that names the next step and stops", () => {
    expect(
      announcesNextStep(
        "Let me check the existing structure and content of the src and test directories to understand how they're organised.",
      ),
    ).toBe(true);
    expect(announcesNextStep("I'll create the file now.")).toBe(true);
    expect(announcesNextStep("Next, I will run the tests.")).toBe(true);
    expect(announcesNextStep("Here is what I will do:")).toBe(true);
  });

  test("only the last paragraph counts", () => {
    expect(
      announcesNextStep(
        "Let me look at the code.\n\nThe tests pass and the README is updated. Nothing else was needed.",
      ),
    ).toBe(false);
    expect(
      announcesNextStep(
        "The file exists already.\n\nNow I need to add the test for it.",
      ),
    ).toBe(true);
  });

  test("a report is never an announcement", () => {
    expect(
      announcesNextStep(
        "I created src/a.js. I could not run npm test because a rule refused it. Everything else is done.",
      ),
    ).toBe(false);
    expect(announcesNextStep("All three items are now done.")).toBe(false);
    expect(
      announcesNextStep(
        "Summary: added reverseWords and its test; tests pass.",
      ),
    ).toBe(false);
    expect(announcesNextStep("Plan: .continuous/plans/x.md")).toBe(false);
  });

  test("empty or plain text is not an announcement", () => {
    expect(announcesNextStep("")).toBe(false);
    expect(announcesNextStep("The function reverses words.")).toBe(false);
  });
});

describe("stopAllowsEmptyRetry", () => {
  test("a plain stop, an unknown stop and no stop reason may be asked again", () => {
    expect(stopAllowsEmptyRetry("stop")).toBe(true);
    expect(stopAllowsEmptyRetry("end_turn")).toBe(true);
    expect(stopAllowsEmptyRetry(undefined)).toBe(true);
  });

  test("a limit or a filter may not: a repeat would hit it again", () => {
    for (const reason of [
      "length",
      "max_tokens",
      "model_context_window_exceeded",
      "content_filter",
      "refusal",
    ]) {
      expect(stopAllowsEmptyRetry(reason)).toBe(false);
    }
  });

  test("Bedrock's own filter and guardrail stops may not either", () => {
    expect(stopAllowsEmptyRetry("guardrail_intervened")).toBe(false);
    expect(stopAllowsEmptyRetry("content_filtered")).toBe(false);
    // Bedrock's ordinary end of turn still may
    expect(stopAllowsEmptyRetry("stop_sequence")).toBe(true);
  });

  test("the case a provider writes its stop reason in does not matter", () => {
    expect(stopAllowsEmptyRetry("MAX_TOKENS")).toBe(false);
    expect(stopAllowsEmptyRetry("Content_Filter")).toBe(false);
    expect(stopAllowsEmptyRetry("GUARDRAIL_INTERVENED")).toBe(false);
    expect(stopAllowsEmptyRetry("STOP")).toBe(true);
  });
});

describe("stopWasFiltered and stopWasOutputLimit", () => {
  test("name the filter family and the output limit in any case", () => {
    for (const reason of [
      "content_filter",
      "refusal",
      "content_filtered",
      "Guardrail_Intervened",
    ]) {
      expect(stopWasFiltered(reason)).toBe(true);
      expect(stopWasOutputLimit(reason)).toBe(false);
    }
    expect(stopWasOutputLimit("length")).toBe(true);
    expect(stopWasOutputLimit("MAX_TOKENS")).toBe(true);
    expect(stopWasFiltered("length")).toBe(false);
    expect(stopWasFiltered(undefined)).toBe(false);
    expect(stopWasOutputLimit(undefined)).toBe(false);
  });
});
