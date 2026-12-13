import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { writeClipboardFlavors } from "./copyAsMarkdown";

class FakeClipboardItem {
  static supports = vi.fn((type: string) =>
    ["text/plain", "text/html"].includes(type),
  );
  constructor(public items: Record<string, Blob>) {}
}

const FLAVORS = {
  plain: "# Hi",
  html: '<h1 style="x">Hi</h1>',
  markdown: "# Hi",
};

const desktop = { jetBrains: false, post: vi.fn() };

function stubClipboard(clipboard: Partial<Clipboard>) {
  Object.defineProperty(navigator, "clipboard", {
    value: clipboard,
    configurable: true,
  });
}

/** document.execCommand("copy") as a browser runs it: a copy event. */
function stubExecCommand(result = true) {
  const setData = vi.fn();
  Object.defineProperty(document, "execCommand", {
    configurable: true,
    value: vi.fn(() => {
      const event = new Event("copy", { cancelable: true }) as Event & {
        clipboardData: unknown;
      };
      event.clipboardData = { setData };
      document.dispatchEvent(event);
      return result;
    }),
  });
  return setData;
}

describe("writeClipboardFlavors", () => {
  beforeEach(() => {
    vi.stubGlobal("ClipboardItem", FakeClipboardItem);
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    // @ts-expect-error the stub is removed again
    delete document.execCommand;
  });

  it("writes text/plain and text/html in one ClipboardItem", async () => {
    const write = vi.fn().mockResolvedValue(undefined);
    stubClipboard({ write, writeText: vi.fn() });

    await expect(writeClipboardFlavors(FLAVORS, desktop)).resolves.toBe("rich");

    const item = write.mock.calls[0][0][0] as FakeClipboardItem;
    expect(Object.keys(item.items).sort()).toEqual(["text/html", "text/plain"]);
    expect(await item.items["text/html"].text()).toBe(FLAVORS.html);
    expect(await item.items["text/plain"].text()).toBe(FLAVORS.plain);
  });

  it("adds the Markdown as a web custom type only when the host says it takes one", async () => {
    FakeClipboardItem.supports.mockImplementation(() => true);
    const write = vi.fn().mockResolvedValue(undefined);
    stubClipboard({ write, writeText: vi.fn() });

    await writeClipboardFlavors(FLAVORS, desktop);

    const item = write.mock.calls[0][0][0] as FakeClipboardItem;
    expect(Object.keys(item.items)).toContain("web text/markdown");
    FakeClipboardItem.supports.mockImplementation((type: string) =>
      ["text/plain", "text/html"].includes(type),
    );
  });

  it("falls back to a copy event, with every flavor, when ClipboardItem is refused", async () => {
    stubClipboard({
      write: vi
        .fn()
        .mockRejectedValue(new DOMException("no", "NotAllowedError")),
      writeText: vi.fn(),
    });
    const setData = stubExecCommand();

    await expect(writeClipboardFlavors(FLAVORS, desktop)).resolves.toBe("rich");

    expect(setData).toHaveBeenCalledWith("text/plain", FLAVORS.plain);
    expect(setData).toHaveBeenCalledWith("text/html", FLAVORS.html);
    expect(setData).toHaveBeenCalledWith("text/markdown", FLAVORS.markdown);
  });

  it("writes plain text, and says so, when the host refuses formatted copies", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    stubClipboard({
      write: vi.fn().mockRejectedValue(new Error("no")),
      writeText,
    });
    stubExecCommand(false);

    await expect(writeClipboardFlavors(FLAVORS, desktop)).resolves.toBe(
      "plain",
    );
    expect(writeText).toHaveBeenCalledWith(FLAVORS.plain);
  });

  it("reports a failure when nothing can be written", async () => {
    stubClipboard({
      write: vi.fn().mockRejectedValue(new Error("no")),
      writeText: vi.fn().mockRejectedValue(new Error("no")),
    });
    stubExecCommand(false);

    await expect(writeClipboardFlavors(FLAVORS, desktop)).resolves.toBe(false);
  });

  it("asks the JetBrains IDE to write text and html", async () => {
    const post = vi.fn();
    await expect(
      writeClipboardFlavors(FLAVORS, { jetBrains: true, post }),
    ).resolves.toBe("rich");
    expect(post).toHaveBeenCalledWith({
      text: FLAVORS.plain,
      html: FLAVORS.html,
    });
  });

  it("writes text only when there is no html", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    const write = vi.fn();
    stubClipboard({ write, writeText });

    await expect(
      writeClipboardFlavors({ plain: "just text" }, desktop),
    ).resolves.toBe("plain");
    expect(write).not.toHaveBeenCalled();
    expect(writeText).toHaveBeenCalledWith("just text");
  });
});
