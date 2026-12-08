import { describe, expect, it, vi } from "vitest";
import type { ContinueConfig, ILLM } from "..";

const saved = vi.hoisted(() => ({ value: {} as Record<string, any> }));

vi.mock("../util/GlobalContext", () => ({
  NO_MODEL_SELECTED: "__none__",
  GlobalContext: class {
    get() {
      return saved.value;
    }
    update(_key: string, value: Record<string, any>) {
      saved.value = value;
    }
  },
}));

import { rectifySelectedModelsFromGlobalContext } from "./selectedModels";

const llm = {
  title: "local",
  model: "m",
  getConfigurationStatus: () => "valid",
} as unknown as ILLM;

function load() {
  const roles = [
    "chat",
    "edit",
    "apply",
    "autocomplete",
    "embed",
    "rerank",
    "reviewer",
  ];
  return rectifySelectedModelsFromGlobalContext(
    {
      modelsByRole: Object.fromEntries(roles.map((r) => [r, [llm]])),
      selectedModelByRole: Object.fromEntries(roles.map((r) => [r, null])),
    } as unknown as ContinueConfig,
    "p",
  ).selectedModelByRole;
}

describe("a role set to None", () => {
  it("stays without a model across reloads", () => {
    saved.value = {
      p: { autocomplete: "__none__", apply: "__none__" },
    };
    for (let i = 0; i < 2; i++) {
      const selected = load();
      expect(selected.autocomplete).toBeNull();
      expect(selected.apply).toBeNull();
      expect(selected.edit?.title).toBe("local");
    }
    // The other roles were rewritten, and None was not lost in doing so
    expect(saved.value.p.autocomplete).toBe("__none__");
    expect(saved.value.p.edit).toBe("local");
  });

  it("is not the same as nothing picked, which takes the first model", () => {
    saved.value = { p: { autocomplete: null } };
    expect(load().autocomplete?.title).toBe("local");
  });

  it("does not apply to Chat", () => {
    saved.value = { p: { chat: "__none__" } };
    expect(load().chat?.title).toBe("local");
  });
});
