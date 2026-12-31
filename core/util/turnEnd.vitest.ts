import { describe, expect, test } from "vitest";
import {
  announcesNextStep,
  announcesStepInChat,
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

describe("announcesStepInChat", () => {
  test.each([
    // Daybreak Blue's own stalls, as they were written in recorded sessions
    "I'll start with the source call sites and client implementations.",
    "I'll inspect only the named workflow directories rather than searching broadly.",
    "I haven't written it yet. I'll write it now as a new file.",
    "I'll separate external addresses into three groups: accounts that really exist, accounts that got approval or recovery mail, and domain probes.\n\nThen I'll look for recurring local-parts or naming patterns that may tie back to the operator.",
    "I'll locate the actual repository and files before designing against the wrong copy.",
    "Let me check the existing structure of the src directory.",
    "Here is what I will do:",
  ])("still catches an announcement: %s", (text) => {
    expect(announcesStepInChat(text)).toBe(true);
  });

  test.each([
    "The fix is in place.\n\nLet me know if you want me to run the full suite.",
    "I changed the parser.\n\nIf you'd like, I'll add a test for the edge case next.",
    "Both options work. Which would you prefer? I'll go with the first unless you say otherwise.",
    "I'll wait for your go-ahead before touching the config.",
    "Let me ask: do you want the migration in this PR?",
    "That covers it. Shall I start on the second repository?",
    "If the design looks right, say go and I'll start.",
  ])(
    "leaves alone a reply that hands the next move to the person: %s",
    (text) => {
      expect(announcesStepInChat(text)).toBe(false);
    },
  );

  test("agrees with announcesNextStep where nothing hands over", () => {
    for (const text of [
      "",
      "The function reverses words.",
      "All three items are now done.",
      "Summary: added reverseWords and its test; tests pass.",
      "I created src/a.js. I could not run npm test because a rule refused it.",
    ]) {
      expect(announcesStepInChat(text)).toBe(announcesNextStep(text));
    }
  });

  test("only the last paragraph can hand over", () => {
    expect(
      announcesStepInChat(
        "Let me know if you disagree.\n\nNow I need to add the test for it.",
      ),
    ).toBe(true);
    expect(
      announcesStepInChat(
        "Now I need to add the test for it.\n\nLet me know if that is fine.",
      ),
    ).toBe(false);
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
