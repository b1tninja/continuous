import { act, fireEvent, screen } from "@testing-library/react";
import type { LoopBudget, LoopState, ModelDescription } from "core";
import { createLoop, stopLoop } from "core/util/loopMode";
import { beforeEach, describe, expect, it } from "vitest";
import { MockIdeMessenger } from "../../context/MockIdeMessenger";
import { useAppSelector } from "../../redux/hooks";
import {
  addRequestUsageToSession,
  setLoop,
} from "../../redux/slices/sessionSlice";
import { setupStore } from "../../redux/store";
import { addAndSelectChatModel } from "../../util/test/config";
import { renderWithProviders } from "../../util/test/render";
import { getAnnouncement, resetAnnouncer } from "../a11y/announcer";
import { loopShowsUsage } from "./LoopItemList";
import { LoopSettingsDialog, useLoopNoteDraft } from "./LoopSettingsDialog";
import { LoopStatusLine } from "./LoopStatusLine";

const PLAN = {
  items: [{ id: "1", text: "Fix it", status: "pending" as const }],
  updatedAt: "2026-11-09T10:00:00Z",
};
const SONNET: ModelDescription = {
  title: "Sonnet",
  model: "claude-sonnet-4-6",
  provider: "anthropic",
  underlyingProviderName: "anthropic",
};
const LOCAL: ModelDescription = {
  title: "Llama",
  model: "llama3",
  provider: "ollama",
  underlyingProviderName: "ollama",
};

function Harness({ dialog }: { dialog: boolean }) {
  const draft = useLoopNoteDraft();
  const loop = useAppSelector((s) => s.session.loop);
  if (!loop) return null;
  return dialog ? (
    <LoopSettingsDialog
      loop={loop}
      open
      onClose={() => {}}
      draft={draft}
      onBudgetApplied={() => {}}
    />
  ) : (
    <LoopStatusLine
      loop={loop}
      settingsOpen={false}
      onToggleSettings={() => {}}
    />
  );
}

const newLoop = (budget: Partial<LoopBudget> = {}) =>
  createLoop(PLAN, {
    now: new Date(),
    sessionTokens: 0,
    costMark: {},
    autonomy: "auto",
    budget,
  });

async function setup(loop: LoopState, { dialog = true, model = SONNET } = {}) {
  const ideMessenger = new MockIdeMessenger();
  const store = setupStore({ ideMessenger });
  await renderWithProviders(<Harness dialog={dialog} />, {
    store,
    mockIdeMessenger: ideMessenger,
  });
  await act(async () => {
    addAndSelectChatModel(store, ideMessenger, model);
    store.dispatch(setLoop(loop));
  });
  /** `n` requests; a million input tokens cost $3 on Sonnet. */
  const spend = (n: number, input = 1000) =>
    act(async () => {
      for (let i = 0; i < n; i++) {
        store.dispatch(
          addRequestUsageToSession({
            provider: model.provider,
            model: model.model,
            usage: { promptTokens: input, completionTokens: 0 },
          }),
        );
      }
    });
  return { store, spend, loop: () => store.getState().session.loop! };
}

const click = (id: string) =>
  act(async () => {
    fireEvent.click(screen.getByTestId(id));
  });
const type = (id: string, value: string) =>
  act(async () => {
    fireEvent.change(screen.getByTestId(id), { target: { value } });
  });
const field = (id: string) => screen.getByTestId(id) as HTMLInputElement;
const text = (id: string) => screen.getByTestId(id).textContent;

beforeEach(() => resetAnnouncer());

describe("cost and request limits in the loop settings", () => {
  it("sets both, changes them while the loop runs, and clears them", async () => {
    const t = await setup(newLoop());
    await t.spend(2, 500_000);
    expect(text("loop-usage-cost")).toBe("Cost: $3.00");
    expect(text("loop-usage-requests")).toBe("Requests: 2");

    await click("loop-budget-toggle");
    expect(field("loop-limit-cost").value).toBe("0");
    expect(screen.queryByTestId("loop-limit-problem")).toBeNull();
    await type("loop-limit-cost", "12.5");
    await type("loop-limit-requests", "40");
    await click("loop-limits-apply");
    expect(t.loop().budget).toMatchObject({ maxCostUsd: 12.5, maxTurns: 40 });
    expect(text("loop-usage-cost")).toContain("$3.00 of $12.50");
    expect(text("loop-usage-requests")).toContain("2 of 40 requests");
    expect(screen.getByTestId("loop-budget-toggle").title).toContain(
      "$12.50, 40 requests",
    );

    // The meters follow the usage
    await t.spend(8, 0);
    const meter = screen.getByRole("meter", { name: "Requests used" });
    expect(meter.getAttribute("aria-valuenow")).toBe("25");
    expect(meter.getAttribute("aria-valuetext")).toBe("10 of 40 requests");

    await click("loop-budget-toggle");
    expect(field("loop-limit-cost").value).toBe("12.5");
    await type("loop-limit-cost", "0");
    await type("loop-limit-requests", "80");
    await click("loop-limits-apply");
    expect(t.loop().budget).toMatchObject({ maxCostUsd: 0, maxTurns: 80 });
    expect(text("loop-usage-cost")).toBe("Cost: $3.00");
  });

  it("shows core's refusal of a value out of range", async () => {
    const t = await setup(newLoop());
    await click("loop-budget-toggle");
    await type("loop-limit-requests", "3");
    await click("loop-limits-apply");
    expect(text("loop-controls-error")).toContain("maxTurns must be");
    expect(t.loop().budget.maxTurns).toBeUndefined();
  });

  it("leaves the caps unset when only another limit changes", async () => {
    const t = await setup(newLoop());
    await click("loop-budget-toggle");
    await type("loop-limit-minutes", "30");
    await click("loop-limits-apply");
    expect(t.loop().budget.maxWallMs).toBe(30 * 60_000);
    expect("maxCostUsd" in t.loop().budget).toBe(false);
    expect("maxTurns" in t.loop().budget).toBe(false);
  });

  it("offers no cost limit on a model without a price, and says why", async () => {
    await setup(newLoop(), { model: LOCAL });
    await click("loop-budget-toggle");
    expect(field("loop-limit-cost").disabled).toBe(true);
    expect(field("loop-limit-requests").disabled).toBe(false);
    expect(text("loop-limit-problem")).toContain("Llama has no price here");
    expect(field("loop-limit-cost").getAttribute("aria-describedby")).toBe(
      screen.getByTestId("loop-limit-problem").id,
    );
  });

  it("warns from 80% under the meters", async () => {
    const t = await setup(newLoop({ maxTurns: 10 }));
    await t.spend(7);
    expect(screen.queryByTestId("loop-usage-warning")).toBeNull();
    await t.spend(1);
    expect(text("loop-usage-warning")).toBe(
      "The loop has used 80% of its request budget (8 of 10 requests).",
    );
  });

  it("counts a cap as a budget that was set", () => {
    expect(loopShowsUsage(newLoop(), false)).toBe(false);
    expect(loopShowsUsage(newLoop({ maxCostUsd: 5 }), false)).toBe(true);
    expect(loopShowsUsage(newLoop({ maxTurns: 50 }), false)).toBe(true);
  });
});

describe("cost and request limits on the status line", () => {
  it("adds nothing to a loop without them", async () => {
    await setup(newLoop(), { dialog: false });
    expect(screen.queryByTestId("loop-strip-caps")).toBeNull();
    expect(screen.queryByTestId("loop-strip-warning")).toBeNull();
  });

  it("shows what is used and announces the 80% warning once", async () => {
    const t = await setup(newLoop({ maxCostUsd: 6, maxTurns: 10 }), {
      dialog: false,
    });
    await t.spend(1, 500_000);
    expect(text("loop-strip-caps")).toBe("$1.50 of $6.00 · 1 of 10 requests");
    await t.spend(7, 0);
    expect(text("loop-strip-warning")).toContain("80% of its request budget");
    const said = getAnnouncement("polite");
    expect(said.text).toContain("80% of its request budget");
    await t.spend(1, 0);
    expect(text("loop-strip-warning")).toContain("90%");
    expect(getAnnouncement("polite").seq).toBe(said.seq);
  });

  it("says which limit stopped the loop, with the figures", async () => {
    const detail = "The loop cost $5.02; its limit is $5.00.";
    await setup(
      stopLoop(newLoop({ maxCostUsd: 5 }), "cost", detail, {
        kind: "cost",
        used: 5.02,
        max: 5,
      }),
      { dialog: false },
    );
    expect(text("loop-strip-cap-stop")).toBe(detail);
    expect(text("loop-waiting-row")).toContain("cost limit reached");
  });
});
