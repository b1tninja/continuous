import { act, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { renderWithProviders } from "../../util/test/render";
import { getAnnouncement, resetAnnouncer } from "../a11y/announcer";
import { CopyIconButton, flavorsForChoice } from "./CopyIconButton";

const MARKDOWN = "## Plan\n\n- **one**\n- two\n\n```sh\nnpm test\n```\n";

class FakeClipboardItem {
  static supports = () => false;
  constructor(public items: Record<string, Blob>) {}
}

describe("CopyIconButton with the message menu", () => {
  let write: ReturnType<typeof vi.fn>;
  let writeText: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    resetAnnouncer();
    vi.stubGlobal("ClipboardItem", FakeClipboardItem);
    write = vi.fn().mockResolvedValue(undefined);
    writeText = vi.fn().mockResolvedValue(undefined);
  });

  // userEvent.setup() (in renderWithProviders) installs its own clipboard,
  // so the stub goes in after the render
  async function renderButton() {
    const rendered = await renderWithProviders(
      <CopyIconButton text={() => MARKDOWN} markdown />,
    );
    Object.defineProperty(navigator, "clipboard", {
      value: { write, writeText },
      configurable: true,
    });
    return rendered;
  }
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("copies formatted by default: html, with the Markdown as text", async () => {
    const { user } = await renderButton();
    await user.click(screen.getByRole("button", { name: "Copy (formatted)" }));

    const item = write.mock.calls[0][0][0] as FakeClipboardItem;
    const html = await item.items["text/html"].text();
    expect(html).toContain("<h2");
    expect(html).toContain("<strong");
    expect(html).toContain("npm test");
    expect(await item.items["text/plain"].text()).toBe(MARKDOWN);
    expect(getAnnouncement("polite").text).toBe("Copied with formatting");
  });

  it("lists the three choices, the default first and named so", async () => {
    const { user } = await renderButton();
    const menu = screen.getByRole("button", { name: "Copy options" });
    act(() => menu.focus());
    await user.keyboard("{Enter}");

    const items = await screen.findAllByRole("menuitem");
    expect(items.map((item) => item.getAttribute("aria-label"))).toEqual([
      "Copy (default): Formatted, for Word, Outlook, Docs and Slack",
      "Copy as Markdown: The source, for GitHub and editors",
      "Copy as text: No formatting marks",
    ]);
  });

  it("copies as text from the menu", async () => {
    const { user } = await renderButton();
    await user.click(screen.getByRole("button", { name: "Copy options" }));
    await user.click(await screen.findByTestId("copy-message-text"));

    expect(write).not.toHaveBeenCalled();
    expect(writeText).toHaveBeenCalledWith(
      "Plan\n\n- one\n- two\n\nnpm test\n",
    );
    expect(getAnnouncement("polite").text).toBe("Copied as text");
  });

  it("copies as Markdown from the menu", async () => {
    const { user } = await renderButton();
    await user.click(screen.getByRole("button", { name: "Copy options" }));
    await user.click(await screen.findByTestId("copy-message-markdown"));

    expect(writeText).toHaveBeenCalledWith(MARKDOWN);
    expect(getAnnouncement("polite").text).toBe("Copied as Markdown");
  });

  it("says when the window only took text", async () => {
    write.mockRejectedValue(new Error("refused"));
    const { user } = await renderButton();
    await user.click(screen.getByRole("button", { name: "Copy (formatted)" }));

    expect(writeText).toHaveBeenCalledWith(MARKDOWN);
    expect(getAnnouncement("polite").text).toBe(
      "Copied as Markdown text. This window does not accept formatted copies.",
    );
  });
});

describe("flavorsForChoice", () => {
  it("writes no html for Markdown or text", () => {
    expect(flavorsForChoice("markdown", MARKDOWN)).toEqual({
      plain: MARKDOWN,
    });
    expect(flavorsForChoice("text", "**a**").html).toBeUndefined();
  });
});
