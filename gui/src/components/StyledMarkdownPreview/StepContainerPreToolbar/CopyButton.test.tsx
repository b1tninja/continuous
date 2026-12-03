import { act, fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { CopyButton } from "./CopyButton";

describe("CopyButton", () => {
  it("is a named button a keyboard can reach, and copies on click", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText },
      configurable: true,
    });
    render(<CopyButton text="npm test" />);

    const button = screen.getByRole("button", { name: "Copy code" });
    expect(button.tagName).toBe("BUTTON");

    await act(async () => {
      fireEvent.click(button);
    });

    expect(writeText).toHaveBeenCalledWith("npm test");
    expect(screen.getByRole("button", { name: "Copied" })).toBeTruthy();
  });
});
