import { act, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { setInlineErrorMessage } from "../../redux/slices/sessionSlice";
import { renderWithProviders } from "../../util/test/render";
import InlineErrorMessage from "./InlineErrorMessage";

const retried = vi.fn();
vi.mock("../../redux/thunks/retryEmptyReply", () => ({
  retryEmptyReply: () => () => {
    retried();
    return Promise.resolve();
  },
}));

const DETAIL =
  "The model stopped without a reply and without a tool call. Stop reason: end_turn.";

describe("the notice for a turn that ended with no reply", () => {
  it("offers Retry when asking again can help, and Retry asks again", async () => {
    const { user, store } = await renderWithProviders(<InlineErrorMessage />);
    await act(async () => {
      store.dispatch(
        setInlineErrorMessage({
          kind: "out-of-context",
          detail: DETAIL,
          retry: true,
        }),
      );
    });
    expect(screen.getByText(DETAIL)).toBeDefined();
    const button = screen.getByRole("button", { name: "Retry" });
    expect(button.tagName).toBe("BUTTON");
    await user.click(button);
    expect(retried).toHaveBeenCalledTimes(1);
  });

  it("has no Retry for a limit or a filter, which a repeat would hit again", async () => {
    const { store } = await renderWithProviders(<InlineErrorMessage />);
    await act(async () => {
      store.dispatch(
        setInlineErrorMessage({
          kind: "out-of-context",
          detail: "The model stopped because the output limit was reached.",
          retry: false,
        }),
      );
    });
    expect(screen.queryByRole("button", { name: "Retry" })).toBeNull();
    expect(screen.getByRole("button", { name: "Hide" })).toBeDefined();
  });
});
