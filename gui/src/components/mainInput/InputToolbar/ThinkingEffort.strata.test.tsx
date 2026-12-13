import { act, screen, waitFor } from "@testing-library/react";
import type { ModelDescription } from "core";
import { STRATA_REASONING_EFFORTS } from "core/llm/localServers";
import { reasoningEffortFromOptions } from "core/llm/reasoningEffort";
import { describe, expect, it } from "vitest";
import { MockIdeMessenger } from "../../../context/MockIdeMessenger";
import { EMPTY_CONFIG, updateConfig } from "../../../redux/slices/configSlice";
import { setupStore } from "../../../redux/store";
import { buildChatRequest } from "../../../redux/util/buildChatRequest";
import { renderWithProviders } from "../../../util/test/render";
import InputToolbar from "../InputToolbar";

/**
 * Issue #1049: Qwen3.8-Flash-Next on Strata, written into config.yaml by
 * hand (no Detect, so no `Name#low` variants), with `provider: openai`.
 */
const strataQwen: ModelDescription = {
  title: "Qwen3.8-Flash-Next",
  model: "Qwen3.8-Flash-Next",
  provider: "openai",
  underlyingProviderName: "openai",
  apiBase: "http://127.0.0.1:8080/v1/",
};

async function renderToolbar(model: ModelDescription) {
  const ideMessenger = new MockIdeMessenger();
  const calls: unknown[] = [];
  ideMessenger.responseHandlers["config/getSerializedProfileInfo"] = () =>
    new Promise(() => {});
  ideMessenger.responseHandlers["config/setModeModels"] = async (data) => {
    calls.push(data);
    return { saved: true };
  };
  const store = setupStore({ ideMessenger });
  const view = await renderWithProviders(
    <InputToolbar activeKey={null} onEnter={() => {}} isMainInput />,
    { store, mockIdeMessenger: ideMessenger },
  );
  await act(async () => {
    store.dispatch(
      updateConfig({
        ...EMPTY_CONFIG,
        selectedModelByRole: {
          ...EMPTY_CONFIG.selectedModelByRole,
          chat: model,
        },
        modelsByRole: { ...EMPTY_CONFIG.modelsByRole, chat: [model] },
      }),
    );
  });
  return { ...view, store, calls };
}

describe("the Thinking menu for Qwen3.8-Flash-Next on Strata (issue #1049)", () => {
  it("shows, with a level for each one Strata accepts", async () => {
    await renderToolbar(strataQwen);
    const select = screen.getByTestId("thinking-effort") as HTMLSelectElement;
    const values = Array.from(select.options)
      .map((o) => o.value)
      .filter(Boolean);
    expect(values).toEqual(["off", "low", "medium", "high"]);
    // Off is Strata's "none"; the others are its own names
    expect(values.map((v) => (v === "off" ? "none" : v))).toEqual(
      STRATA_REASONING_EFFORTS,
    );
  });

  it("puts the chosen level into the next request", async () => {
    const { user, calls, store } = await renderToolbar(strataQwen);
    for (const level of ["low", "medium", "high", "off"] as const) {
      await user.selectOptions(screen.getByLabelText("Thinking"), level);
      await waitFor(() =>
        expect(
          store.getState().config.config.modeModels?.agent?.reasoningEffort,
        ).toBe(level),
      );
      const { completionOptions } = buildChatRequest({
        ...store.getState(),
        session: {
          ...store.getState().session,
          history: [
            {
              message: { id: "u1", role: "user", content: "hi" },
              contextItems: [],
            },
          ],
        },
      });
      // What core sends Strata as `reasoning_effort` (core/llm/localReasoning.ts)
      expect(reasoningEffortFromOptions(completionOptions)).toBe(
        level === "off" ? "none" : level,
      );
    }
    expect(calls).toHaveLength(4);
  });
});
