import { fireEvent, render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { CopyEvidenceButton } from "./CopyEvidenceButton";

it("copies the evidence record as text", async () => {
  const writeText = vi.fn().mockResolvedValue(undefined);
  Object.assign(navigator, { clipboard: { writeText } });
  render(<CopyEvidenceButton evidence={"Tool call evidence\nConditions: x"} />);
  fireEvent.click(screen.getByRole("button", { name: "Copy details" }));
  expect(writeText).toHaveBeenCalledWith("Tool call evidence\nConditions: x");
  expect(
    await screen.findByRole("button", { name: "Details copied" }),
  ).toBeTruthy();
});
