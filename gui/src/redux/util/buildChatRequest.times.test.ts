import type { ModelDescription } from "core";
import { describe, expect, it } from "vitest";
import { getEmptyRootState } from "../../util/test/mockStore";
import type { RootState } from "../store";
import { buildChatRequest } from "./buildChatRequest";

const local = (model: string): ModelDescription => ({
  title: model,
  model,
  provider: "openai",
  underlyingProviderName: "openai",
  apiBase: "http://127.0.0.1:8080/v1/",
});

describe("message times (issue #1075)", () => {
  it("are never sent to the model", () => {
    const state = getEmptyRootState();
    const at = 1_765_432_109_876;
    const withTimes: RootState = {
      ...state,
      config: {
        ...state.config,
        config: {
          ...state.config.config,
          selectedModelByRole: {
            ...state.config.config.selectedModelByRole,
            chat: local("Qwen3.8-Flash-Next"),
          },
        },
      },
      session: {
        ...state.session,
        history: [
          {
            message: { id: "u1", role: "user", content: "list the files" },
            contextItems: [],
            createdAt: at,
          },
          {
            message: { id: "a1", role: "assistant", content: "Done." },
            contextItems: [],
            createdAt: at + 1,
          },
          {
            message: { id: "u2", role: "user", content: "thanks" },
            contextItems: [],
            createdAt: at + 2,
          },
        ],
      },
    };
    const request = buildChatRequest(withTimes);
    const sent = JSON.stringify(request.messages);
    expect(sent).not.toContain(String(at).slice(0, 8));
    expect(sent).not.toContain("createdAt");

    const without: RootState = {
      ...withTimes,
      session: {
        ...withTimes.session,
        history: withTimes.session.history.map(
          ({ createdAt: _c, ...item }) => item,
        ),
      },
    };
    expect(buildChatRequest(without).messages).toEqual(request.messages);
  });
});
