import { act, screen } from "@testing-library/react";
import { ToolCallState } from "core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { renderWithProviders } from "../../../util/test/render";
import { STREAMING_CARD_UPDATE_MS, ToolCallDiv } from "./index";

// Counts how often the file's contents are drawn, and with what
const drawn: string[] = [];
vi.mock("./CreateFile", () => ({
  CreateFile: (props: any) => {
    drawn.push(props.fileContents);
    return <pre data-testid="file">{props.fileContents}</pre>;
  },
}));

function createFile(
  contents: string,
  status: ToolCallState["status"] = "generating",
  close = false,
): ToolCallState {
  const args = { filepath: "src/foo.ts", contents };
  const raw = JSON.stringify(args);
  return {
    toolCallId: "c1",
    status,
    toolCall: {
      id: "c1",
      type: "function",
      function: {
        name: "create_new_file",
        // Cut before the closing quote and brace while it streams
        arguments: close ? raw : raw.slice(0, -2),
      },
    },
    parsedArgs: args,
  };
}

describe("ToolCallDiv while a call streams", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    drawn.length = 0;
  });
  afterEach(() => vi.useRealTimers());

  it("shows the target and the lines so far, and redraws the contents a few times a second, not per delta", async () => {
    const lines = (n: number) =>
      Array.from({ length: n }, (_, i) => `l${i}`).join("\n");
    const { rerender } = await renderWithProviders(
      <ToolCallDiv toolCallStates={[createFile(lines(1))]} historyIndex={1} />,
    );
    expect(screen.getByTestId("tool-call-progress").textContent).toBe(
      "Arguments so far: src/foo.ts, 2 characters",
    );
    const before = drawn.length;

    // Twenty deltas inside one update window
    for (let n = 2; n <= 21; n++) {
      await act(async () => {
        rerender(
          <ToolCallDiv
            toolCallStates={[createFile(lines(n))]}
            historyIndex={1}
          />,
        );
      });
    }
    expect(drawn.length - before).toBeLessThanOrEqual(1);
    await act(async () => {
      vi.advanceTimersByTime(STREAMING_CARD_UPDATE_MS);
    });
    expect(screen.getByTestId("tool-call-progress").textContent).toBe(
      "Arguments so far: src/foo.ts, 21 lines",
    );
    expect(drawn.length - before).toBeLessThanOrEqual(2);

    // Once written, the final arguments show at once and the line goes
    await act(async () => {
      rerender(
        <ToolCallDiv
          toolCallStates={[createFile(lines(30), "generated", true)]}
          historyIndex={1}
        />,
      );
    });
    expect(screen.queryByTestId("tool-call-progress")).toBeNull();
    expect(drawn.at(-1)).toBe(lines(30));
  });

  it("shows how long a running call has run, ticking each second", async () => {
    const running: ToolCallState = {
      ...createFile("x", "calling", true),
      startedAt: Date.now(),
    };
    await renderWithProviders(
      <ToolCallDiv toolCallStates={[running]} historyIndex={1} />,
    );
    expect(screen.queryByTestId("tool-call-running-time")).toBeNull();
    await act(async () => {
      vi.advanceTimersByTime(42_000);
    });
    expect(screen.getByTestId("tool-call-running-time").textContent).toBe(
      "42 s",
    );
    await act(async () => {
      vi.advanceTimersByTime(1_000);
    });
    expect(screen.getByTestId("tool-call-running-time").textContent).toBe(
      "43 s",
    );
  });
});
