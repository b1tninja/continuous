import { act, fireEvent, screen } from "@testing-library/react";
import type { ConfigCheck } from "core/llm/configChecks";
import { beforeEach, describe, expect, it } from "vitest";
import { MockIdeMessenger } from "../../context/MockIdeMessenger";
import { EMPTY_CONFIG, updateConfig } from "../../redux/slices/configSlice";
import { setupStore } from "../../redux/store";
import {
  noteSymptom,
  outputLimitSymptom,
  resetSymptoms,
} from "../../util/observedSymptoms";
import { renderWithProviders } from "../../util/test/render";
import {
  checkToShow,
  ModelConfigNotice,
  resetModelConfigNoticeForTests,
} from "./ModelConfigNotice";

const ABOVE: ConfigCheck = {
  id: "window-above-server:2000000:1048576",
  severity: "error",
  text: "contextLength is 2,000,000 but the server at 127.0.0.1:8088 runs qwen4-35b-a3b with 1,048,576; requests past that would be refused, so 1,048,576 is used. Set contextLength to 1,048,576 or remove it.",
};
const INFO: ConfigCheck = {
  id: "max-on-filling-server:4096",
  severity: "info",
  text: "maxTokens 4,096 is sent to a server that needs no limit; replies stop at 4,096 tokens. Remove it to let the server decide.",
};

const basalt = (checks: ConfigCheck[]) => ({
  title: "Basalt",
  provider: "openai",
  model: "qwen4-35b-a3b",
  underlyingProviderName: "openai",
  apiBase: "http://127.0.0.1:8088/v1/",
  configChecks: checks,
});

async function render(checks: ConfigCheck[]) {
  const ideMessenger = new MockIdeMessenger();
  const store = setupStore({ ideMessenger });
  await renderWithProviders(<ModelConfigNotice />, {
    store,
    mockIdeMessenger: ideMessenger,
  });
  const model = basalt(checks);
  await act(async () => {
    store.dispatch(
      updateConfig({
        ...EMPTY_CONFIG,
        selectedModelByRole: {
          ...EMPTY_CONFIG.selectedModelByRole,
          chat: model,
        },
        modelsByRole: { ...EMPTY_CONFIG.modelsByRole, chat: [model] },
      } as any),
    );
  });
  return store;
}

beforeEach(() => {
  resetModelConfigNoticeForTests();
  resetSymptoms();
});

describe("ModelConfigNotice", () => {
  it("shows the most severe check, and the next one once it is dismissed", async () => {
    await render([ABOVE, INFO]);
    expect(screen.getByTestId("model-config-notice").textContent).toContain(
      "contextLength is 2,000,000",
    );
    fireEvent.click(screen.getByTestId("model-config-notice-dismiss"));
    expect(screen.getByTestId("model-config-notice").textContent).toContain(
      "maxTokens 4,096",
    );
  });

  it("a dismissed check stays dismissed until its values change", () => {
    expect(checkToShow([ABOVE], [ABOVE.id])).toBeUndefined();
    const changed = { ...ABOVE, id: "window-above-server:3000000:1048576" };
    expect(checkToShow([changed], [ABOVE.id])).toBe(changed);
  });

  it("shows nothing for a model with no checks", async () => {
    await render([]);
    expect(screen.queryByTestId("model-config-notice")).toBeNull();
  });

  it("says once when a reply stopped at the limit the person set", async () => {
    await render([]);
    const symptom = outputLimitSymptom({
      model: "Basalt",
      stopReason: "length",
      maxTokens: 4096,
      askedMaxTokens: 4096,
      maxTokensSource: "config",
      local: true,
    });
    act(() => noteSymptom(symptom));
    expect(screen.getByTestId("model-config-notice").textContent).toContain(
      "The reply stopped at the 4,096-token limit (maxTokens).",
    );
    fireEvent.click(screen.getByTestId("model-config-notice-dismiss"));
    expect(screen.queryByTestId("model-config-notice")).toBeNull();
    // The same symptom is not shown again this session
    act(() => noteSymptom(symptom));
    expect(screen.queryByTestId("model-config-notice")).toBeNull();
  });
});

describe("outputLimitSymptom", () => {
  const base = {
    model: "Basalt",
    stopReason: "length",
    maxTokens: 4096,
    askedMaxTokens: 4096,
    maxTokensSource: "config",
    local: true,
  };
  it("not when the room left in the window, not the setting, was the limit", () => {
    expect(
      outputLimitSymptom({ ...base, maxTokens: 900, askedMaxTokens: 4096 }),
    ).toBeUndefined();
  });
  it("only for a local model, a length stop and a limit someone set", () => {
    expect(outputLimitSymptom(base)?.id).toBe("output-limit:Basalt:4096");
    expect(outputLimitSymptom({ ...base, local: false })).toBeUndefined();
    expect(outputLimitSymptom({ ...base, stopReason: "stop" })).toBeUndefined();
    expect(
      outputLimitSymptom({ ...base, maxTokensSource: "none" }),
    ).toBeUndefined();
  });
});
