import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ToolTip } from "./Tooltip";

// Uses the real react-tooltip, so this covers the wiring end to end.
beforeEach(() => {
  // floating-ui observes the anchor; jsdom has neither observer.
  class NoopObserver {
    observe() {}
    unobserve() {}
    disconnect() {}
    takeRecords() {
      return [];
    }
  }
  vi.stubGlobal("IntersectionObserver", NoopObserver);
  vi.stubGlobal("ResizeObserver", NoopObserver);
  const portal = document.createElement("div");
  portal.id = "tooltip-portal-div";
  document.body.appendChild(portal);
});

afterEach(() => {
  document.getElementById("tooltip-portal-div")?.remove();
  vi.unstubAllGlobals();
});

async function openTooltip() {
  render(
    <ToolTip content="Select Model">
      <button type="button">Model</button>
    </ToolTip>,
  );
  fireEvent.mouseEnter(screen.getByRole("button"));
  await waitFor(
    () => expect(document.querySelector(".react-tooltip__show")).not.toBeNull(),
    { timeout: 2000 },
  );
}

describe("ToolTip with react-tooltip", () => {
  it("shows after the delay and closes when the user types", async () => {
    await openTooltip();
    expect(screen.getByRole("tooltip").textContent).toBe("Select Model");
    fireEvent.keyDown(document.body, { key: "a" });
    await waitFor(() =>
      expect(document.querySelector(".react-tooltip__show")).toBeNull(),
    );
  });

  it("closes on Escape", async () => {
    await openTooltip();
    fireEvent.keyDown(document.body, { key: "Escape" });
    await waitFor(() =>
      expect(document.querySelector(".react-tooltip__show")).toBeNull(),
    );
  });
});
