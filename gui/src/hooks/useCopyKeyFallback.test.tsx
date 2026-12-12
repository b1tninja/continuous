import { act, renderHook } from "@testing-library/react";
import type { PropsWithChildren } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { IdeMessengerProvider } from "../context/IdeMessenger";
import { MockIdeMessenger } from "../context/MockIdeMessenger";
import { rememberSelectionCopy } from "../util/selectionCopyHtml";
import { COPY_FALLBACK_MS, useCopyKeyFallback } from "./useCopyKeyFallback";

const isJetBrains = vi.hoisted(() => vi.fn(() => false));
vi.mock("../util", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../util")>()),
  isJetBrains,
  isMetaEquivalentKeyPressed: (e: KeyboardEvent) => e.ctrlKey || e.metaKey,
}));

function setup() {
  const messenger = new MockIdeMessenger();
  const post = vi.spyOn(messenger, "post");
  const wrapper = ({ children }: PropsWithChildren) => (
    <IdeMessengerProvider messenger={messenger}>
      {children}
    </IdeMessengerProvider>
  );
  renderHook(() => useCopyKeyFallback(), { wrapper });
  return { post };
}

function selectText(text: string) {
  const p = document.createElement("p");
  p.textContent = text;
  document.body.append(p);
  const range = document.createRange();
  range.selectNodeContents(p);
  window.getSelection()!.removeAllRanges();
  window.getSelection()!.addRange(range);
}

function pressCopy({ withCopyEvent }: { withCopyEvent: boolean }) {
  window.dispatchEvent(
    new KeyboardEvent("keydown", { code: "KeyC", key: "c", ctrlKey: true }),
  );
  if (withCopyEvent) document.dispatchEvent(new Event("copy"));
  act(() => {
    vi.advanceTimersByTime(COPY_FALLBACK_MS + 1);
  });
}

describe("useCopyKeyFallback", () => {
  let writeText: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    vi.useFakeTimers();
    isJetBrains.mockReturnValue(false);
    writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText },
      configurable: true,
    });
    selectText("selected words");
  });
  afterEach(() => {
    vi.useRealTimers();
    document.body.innerHTML = "";
  });

  it("leaves the clipboard alone when the host's copy ran", () => {
    setup();
    pressCopy({ withCopyEvent: true });
    expect(writeText).not.toHaveBeenCalled();
  });

  it("writes the selection when no copy event came", () => {
    setup();
    pressCopy({ withCopyEvent: false });
    expect(writeText).toHaveBeenCalledWith("selected words");
  });

  it("in JetBrains, has the IDE write the formatted copy the chat made", () => {
    isJetBrains.mockReturnValue(true);
    const { post } = setup();
    window.dispatchEvent(
      new KeyboardEvent("keydown", { code: "KeyC", key: "c", ctrlKey: true }),
    );
    rememberSelectionCopy({ plain: "selected words", html: "<p>x</p>" });
    document.dispatchEvent(new Event("copy"));
    act(() => {
      vi.advanceTimersByTime(COPY_FALLBACK_MS + 1);
    });
    expect(post).toHaveBeenCalledWith("copyText", {
      text: "selected words",
      html: "<p>x</p>",
    });
    expect(writeText).not.toHaveBeenCalled();
  });
});
