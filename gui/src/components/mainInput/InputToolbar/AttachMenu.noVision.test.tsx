import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { MockIdeMessenger } from "../../../context/MockIdeMessenger";
import { setupStore } from "../../../redux/store";
import { addAndSelectChatModel } from "../../../util/test/config";
import { renderWithProviders } from "../../../util/test/render";
import { AttachMenu } from "./AttachMenu";

async function openMenu(uploadImage: boolean) {
  const ideMessenger = new MockIdeMessenger();
  const store = setupStore({ ideMessenger });
  await renderWithProviders(
    <AttachMenu onAddContextItem={vi.fn()} onImageFilesSelected={vi.fn()} />,
    { store, mockIdeMessenger: ideMessenger },
  );
  addAndSelectChatModel(store, ideMessenger, {
    model: "text-only",
    provider: "mock",
    title: "Text only",
    underlyingProviderName: "mock",
    capabilities: { uploadImage },
  });
  const user = userEvent.setup();
  await user.click(await screen.findByTestId("attach-menu-button"));
}

describe("Attach image for a model that does not read images", () => {
  it("keeps the item, disabled, and says why", async () => {
    await openMenu(false);
    const item = await screen.findByTestId("attach-image-item");
    expect(item.getAttribute("aria-disabled")).toBe("true");
    expect(screen.getByTestId("attach-image-reason").textContent).toBe(
      "The selected model does not read images",
    );
  });

  it("is a normal item, with no reason, for a model that reads images", async () => {
    await openMenu(true);
    const item = await screen.findByTestId("attach-image-item");
    expect(item.getAttribute("aria-disabled")).toBeNull();
    expect(screen.queryByTestId("attach-image-reason")).toBeNull();
  });
});
