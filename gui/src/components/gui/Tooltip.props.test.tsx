import { act, fireEvent, render } from "@testing-library/react";
import { forwardRef, useImperativeHandle } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  DEFAULT_TOOLTIP_DELAY_MS,
  PROMPT_TOOLTIP_DELAY_MS,
  ToolTip,
  placeAwayFromPrompt,
} from "./Tooltip";

const seen = vi.hoisted(() => ({
  props: [] as Record<string, any>[],
  close: undefined as undefined | ReturnType<typeof vi.fn>,
}));

// A stand-in for react-tooltip that records its props and exposes `close`.
vi.mock("react-tooltip", () => ({
  Tooltip: forwardRef<unknown, Record<string, any>>((props, ref) => {
    seen.props.push(props);
    useImperativeHandle(ref, () => ({ close: seen.close! }));
    return <div data-testid="tip">{props.children}</div>;
  }),
}));

const last = () => seen.props[seen.props.length - 1];

beforeEach(() => {
  seen.props.length = 0;
  seen.close = vi.fn();
  const portal = document.createElement("div");
  portal.id = "tooltip-portal-div";
  document.body.appendChild(portal);
});

afterEach(() => {
  document.getElementById("tooltip-portal-div")?.remove();
});

describe("placeAwayFromPrompt", () => {
  it("moves top placements to the bottom and leaves others alone", () => {
    expect(placeAwayFromPrompt("top")).toBe("bottom");
    expect(placeAwayFromPrompt("top-start")).toBe("bottom-start");
    expect(placeAwayFromPrompt("top-end")).toBe("bottom-end");
    expect(placeAwayFromPrompt("bottom")).toBe("bottom");
    expect(placeAwayFromPrompt("left")).toBe("left");
    expect(placeAwayFromPrompt()).toBe("bottom");
  });
});

describe("ToolTip props", () => {
  it("keeps the 200ms delay and the given place by default", () => {
    render(
      <ToolTip place="top" content="Hi">
        <span>x</span>
      </ToolTip>,
    );
    expect(last().delayShow).toBe(DEFAULT_TOOLTIP_DELAY_MS);
    expect(DEFAULT_TOOLTIP_DELAY_MS).toBe(200);
    expect(last().place).toBe("top");
  });

  it("opens away from the prompt, later and further out, with nearPrompt", () => {
    render(
      <ToolTip nearPrompt place="top-end" content="Hi">
        <span>x</span>
      </ToolTip>,
    );
    expect(last().place).toBe("bottom-end");
    expect(last().delayShow).toBe(PROMPT_TOOLTIP_DELAY_MS);
    expect(PROMPT_TOOLTIP_DELAY_MS).toBeGreaterThan(DEFAULT_TOOLTIP_DELAY_MS);
    expect(last().offset).toBeGreaterThan(10);
  });

  it("lets a caller's explicit delay win", () => {
    render(
      <ToolTip nearPrompt delayShow={700} content="Hi">
        <span>x</span>
      </ToolTip>,
    );
    expect(last().delayShow).toBe(700);
  });

  it("closes on escape, scroll and click, and never takes the pointer", () => {
    render(
      <ToolTip content="Hi">
        <span>x</span>
      </ToolTip>,
    );
    expect(last().globalCloseEvents).toMatchObject({
      escape: true,
      scroll: true,
      clickOutsideAnchor: true,
    });
    expect(last().closeEvents).toMatchObject({
      mouseleave: true,
      blur: true,
      click: true,
    });
    expect(last().style.pointerEvents).toBe("none");
    expect(last().clickable).toBeUndefined();
  });

  it("names an icon-only button from the tooltip text", () => {
    const { getByRole } = render(
      <ToolTip content="Send">
        <button type="button">
          <svg />
        </button>
      </ToolTip>,
    );
    expect(getByRole("button").getAttribute("aria-label")).toBe("Send");
  });
});

describe("close on typing", () => {
  it("calls close on keydown only while the tooltip is showing", () => {
    const afterShow = vi.fn();
    render(
      <ToolTip content="Hi" afterShow={afterShow}>
        <span>x</span>
      </ToolTip>,
    );
    fireEvent.keyDown(document.body, { key: "a" });
    expect(seen.close).not.toHaveBeenCalled();

    act(() => last().afterShow());
    expect(afterShow).toHaveBeenCalled();
    fireEvent.keyDown(document.body, { key: "a" });
    expect(seen.close).toHaveBeenCalledTimes(1);

    act(() => last().afterHide());
    fireEvent.keyDown(document.body, { key: "b" });
    expect(seen.close).toHaveBeenCalledTimes(1);
  });

  it("hears keys typed into a field that stops propagation", () => {
    render(
      <ToolTip content="Hi">
        <span>x</span>
      </ToolTip>,
    );
    act(() => last().afterShow());
    const input = document.createElement("textarea");
    input.addEventListener("keydown", (e) => e.stopPropagation());
    document.body.appendChild(input);
    fireEvent.keyDown(input, { key: "a" });
    expect(seen.close).toHaveBeenCalledTimes(1);
    input.remove();
  });
});
