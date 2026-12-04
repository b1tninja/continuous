import { render, screen } from "@testing-library/react";
import type { ChatHistoryItem } from "core";
import { describe, expect, it } from "vitest";
import { TurnModelLine } from "./TurnModelLine";

const item = (promptLogs: ChatHistoryItem["promptLogs"]): ChatHistoryItem => ({
  message: { role: "assistant", content: "done" },
  contextItems: [],
  promptLogs,
});

describe("TurnModelLine", () => {
  it("names the model and the effort the last request used", () => {
    render(
      <TurnModelLine
        item={item([
          {
            modelTitle: "Sonnet",
            modelProvider: "anthropic",
            prompt: "",
            completion: "",
            reasoning: { enabled: true, budgetTokens: 4096 },
          },
        ])}
      />,
    );
    expect(screen.getByTestId("turn-model-line").textContent).toBe(
      "Sonnet · medium reasoning",
    );
  });

  it("shows nothing for a turn with no logged request", () => {
    render(<TurnModelLine item={item(undefined)} />);
    expect(screen.queryByTestId("turn-model-line")).toBeNull();
  });
});
