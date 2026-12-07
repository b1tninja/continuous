import { fireEvent, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { MockIdeMessenger } from "../../context/MockIdeMessenger";
import { renderWithProviders } from "../../util/test/render";
import { ContextWindowSlider } from "./ContextWindowSlider";

/** The messenger with the two requests the slider makes answered. */
function messenger(
  opts: {
    previewError?: string;
    saveError?: string;
  } = {},
) {
  const m = new MockIdeMessenger();
  const preview = vi.fn(async (_req: unknown) => ({
    errors: [],
    changed: true,
    diff: [],
    baseHash: "h1",
    ...(opts.previewError ? { error: opts.previewError } : {}),
  }));
  const save = vi.fn(async (_req: unknown) => ({
    saved: !opts.saveError,
    errors: [],
    ...(opts.saveError ? { error: opts.saveError } : {}),
  }));
  m.responseHandlers["config/previewModelEdit"] = preview;
  m.responseHandlers["config/saveModelEdit"] = save;
  return { m, preview, save };
}

async function setup(
  props: Partial<React.ComponentProps<typeof ContextWindowSlider>> = {},
  opts: Parameters<typeof messenger>[0] = {},
) {
  const { m, preview, save } = messenger(opts);
  await renderWithProviders(
    <ContextWindowSlider title="Sonnet" window={200_000} {...props} />,
    { mockIdeMessenger: m },
  );
  const slider = screen.getByRole("slider") as HTMLInputElement;
  return { slider, preview, save };
}

/** Moves the slider to a notch and lets go. */
function dragTo(slider: HTMLInputElement, index: number) {
  fireEvent.change(slider, { target: { value: String(index) } });
  fireEvent.pointerUp(slider);
}

describe("ContextWindowSlider", () => {
  it("shows the window in use, named the way models name it", async () => {
    await setup();
    expect(screen.getByTestId("context-window-value")).toHaveTextContent(
      "200K tokens",
    );
  });

  it("says when the window is a stand-in", async () => {
    await setup({ window: 128_000, unknown: true });
    expect(screen.getByTestId("context-window-value")).toHaveTextContent(
      "128K tokens (assumed)",
    );
  });

  it("moves between notches, not through every number", async () => {
    const { slider } = await setup();
    const notches = Number(slider.max) + 1;
    // The base sizes plus the window in use
    expect(notches).toBeGreaterThanOrEqual(10);
    expect(notches).toBeLessThan(20);
    expect(slider.step).toBe("1");
  });

  it("saves the notch it is let go on, through preview then save", async () => {
    const { slider, preview, save } = await setup();
    dragTo(slider, Number(slider.max)); // the largest notch
    await waitFor(() => expect(save).toHaveBeenCalled());
    const ops = [{ path: ["contextLength"], value: 2_000_000 }];
    expect((preview.mock.calls[0][0] as { ops: unknown }).ops).toEqual(ops);
    expect(save.mock.calls[0][0]).toMatchObject({
      title: "Sonnet",
      ops,
      baseHash: "h1",
    });
  });

  it("saves nothing when it is let go where it was", async () => {
    const { slider, preview, save } = await setup();
    fireEvent.pointerUp(slider);
    await Promise.resolve();
    expect(preview).not.toHaveBeenCalled();
    expect(save).not.toHaveBeenCalled();
  });

  it("does not save a change the preview refuses, and says why", async () => {
    const { slider, save } = await setup(
      {},
      { previewError: "This config has no models list." },
    );
    dragTo(slider, 0);
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "This config has no models list.",
    );
    expect(save).not.toHaveBeenCalled();
    // The slider goes back to the window that is still in use
    expect(screen.getByTestId("context-window-value")).toHaveTextContent(
      "200K tokens",
    );
  });

  it("says when the save fails, and goes back", async () => {
    const { slider } = await setup({}, { saveError: "The file changed." });
    dragTo(slider, 0);
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "The file changed.",
    );
    expect(screen.getByTestId("context-window-value")).toHaveTextContent(
      "200K tokens",
    );
  });
});
