import { screen, waitFor } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { box, saveButton, setupTable } from "./modeModelsTableTestUtils";

const sw = (id: string) => screen.getByTestId(id) as HTMLInputElement;

describe("ModeModelsTable: Plan and Act switch", () => {
  it("starts with the switch off: one Plan and Act column, no Plan, Loop, Re-plan or Subagent", async () => {
    await setupTable(undefined, undefined, {}, true);
    expect(sw("split-plan-act").checked).toBe(false);
    expect(sw("show-advanced-uses").checked).toBe(false);
    expect(box("Plan and Act", "Alpha")).toBeTruthy();
    for (const hidden of ["Plan", "Loop", "Re-plan", "Subagent"]) {
      expect(screen.queryByLabelText(`${hidden}: Alpha`)).toBeNull();
      expect(
        screen.queryByLabelText(`Default for ${hidden}: Alpha`),
      ).toBeNull();
    }
  });

  it("with the switch off, a pick in Plan and Act is saved for both modes", async () => {
    const { user, calls } = await setupTable(undefined, undefined, {}, true);
    await user.click(box("Plan and Act", "Bravo"));
    await user.click(saveButton());
    await waitFor(() => expect(calls).toHaveLength(1));
    expect(calls[0]).toEqual({
      plan: { model: "Bravo" },
      agent: { model: "Bravo" },
    });
  });

  it("turning the switch on separates the columns, and an edit then reaches one mode", async () => {
    const { user, calls } = await setupTable(undefined, undefined, {}, true);
    await user.click(sw("split-plan-act"));
    await user.click(box("Plan", "Charlie"));
    await user.click(saveButton());
    await waitFor(() => expect(calls).toHaveLength(1));
    expect(calls[0]).toEqual({
      plan: { model: "Charlie" },
    });
  });

  it("Advanced shows the Loop, Re-plan and Subagent columns", async () => {
    const { user } = await setupTable(undefined, undefined, {}, true);
    await user.click(sw("show-advanced-uses"));
    expect(screen.getByLabelText("Default for Loop: Alpha")).toBeTruthy();
    expect(screen.getByLabelText("Default for Re-plan: Alpha")).toBeTruthy();
    expect(screen.getByLabelText("Default for Subagent: Alpha")).toBeTruthy();
  });

  it("Plan and Agent that differ in the config keep the switch on and locked", async () => {
    await setupTable(
      { plan: { title: "Alpha" }, agent: { title: "Bravo" } },
      undefined,
      {},
      true,
    );
    expect(sw("split-plan-act").checked).toBe(true);
    expect(sw("split-plan-act").disabled).toBe(true);
    expect(screen.getByTestId("split-locked")).toBeTruthy();
    expect(box("Plan", "Alpha")).toBeTruthy();
  });

  it("a Loop choice in the config keeps Advanced open", async () => {
    await setupTable({ loop: { title: "Bravo" } }, undefined, {}, true);
    expect(sw("show-advanced-uses").checked).toBe(true);
    expect(sw("show-advanced-uses").disabled).toBe(true);
    expect(screen.getByLabelText("Default for Loop: Bravo")).toBeTruthy();
  });
});
