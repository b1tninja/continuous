import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getAnnouncement, resetAnnouncer } from "../components/a11y/announcer";
import useCopy from "./useCopy";

function stubClipboard(writeText: (text: string) => Promise<void>) {
  Object.defineProperty(navigator, "clipboard", {
    value: { writeText },
    configurable: true,
  });
}

describe("useCopy", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    resetAnnouncer();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("marks the text copied and says so after the write succeeds", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    stubClipboard(writeText);
    const { result } = renderHook(() => useCopy("hello"));

    await act(async () => {
      await result.current.copyText();
    });

    expect(writeText).toHaveBeenCalledWith("hello");
    expect(result.current.copied).toBe(true);
    expect(getAnnouncement("polite").text).toBe("Copied");
    act(() => {
      vi.advanceTimersByTime(2000);
    });
    expect(result.current.copied).toBe(false);
  });

  it("does not claim a copy when the clipboard refuses, and says it failed", async () => {
    stubClipboard(vi.fn().mockRejectedValue(new Error("denied")));
    const { result } = renderHook(() => useCopy("hello"));

    await act(async () => {
      await result.current.copyText();
    });

    expect(result.current.copied).toBe(false);
    expect(getAnnouncement("polite").text).toBe(
      "Could not copy. The clipboard is blocked.",
    );
  });
});
