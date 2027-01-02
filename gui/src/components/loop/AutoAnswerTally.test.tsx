import { act, fireEvent, screen } from "@testing-library/react";
import type { LoopState } from "core";
import {
  addAutoDecision,
  createLoop,
  endReplan,
  startItemRun,
  startReplan,
  stopLoop,
} from "core/util/loopMode";
import { parsePlanFile, serializePlanFile } from "core/util/planFile";
import { describe, expect, it } from "vitest";
import { MockIdeMessenger } from "../../context/MockIdeMessenger";
import {
  setLoop,
  setLoopRequested,
  setPlanFile,
} from "../../redux/slices/sessionSlice";
import { setPolicyLevel } from "../../redux/slices/uiSlice";
import { setupStore } from "../../redux/store";
import { acceptLoopPlan, startLoopFromPlan } from "../../redux/thunks/loop";
import { holdQuestionImpl } from "../../util/clientTools/loopToolsImpl";
import { presentPlanImpl } from "../../util/clientTools/presentPlanImpl";
import { renderWithProviders } from "../../util/test/render";
import { LoopInbox } from "../mainInput/LoopInbox";

const WS = "file:///work/repo";
const URI = `${WS}/.continuous/plans/add-retry.md`;
const DECISIONS = [
  { question: "Which backoff?", options: ["fixed", "jitter (recommended)"] },
  { question: "Max tries?", options: ["3", "5"] },
  { question: "Which log name?" },
];
const ARGS = {
  title: "Add retry",
  plan: "Wrap upload() in a retry.",
  todos: ["Add a helper"],
  decisions: DECISIONS,
};
const TALLY =
  "3 questions answered for you, 1 of them by taking the first option, 1 with no option to pick";

function setup(questions: "cautious" | "permissive" | "delegate") {
  const files: Record<string, string> = {
    [URI]: serializePlanFile({
      title: "Add retry",
      body: "Wrap it.",
      items: [{ id: "1", status: "pending", text: "Add a helper" }],
      decisions: DECISIONS,
    }),
  };
  const audits: any[] = [];
  const ideMessenger = new MockIdeMessenger();
  const h = ideMessenger.responseHandlers as any;
  h.getWorkspaceDirs = async () => [WS];
  h.readFile = async (d: any) => files[d.filepath] ?? "";
  h.fileExists = async (d: any) => (d.filepath ?? d.fileUri) in files;
  h.writeFile = async (d: any) => {
    files[d.path] = d.contents;
  };
  h["audit/autoAnswer"] = async (d: any) => {
    audits.push(d);
  };
  const store = setupStore({ ideMessenger });
  store.dispatch(setPolicyLevel({ area: "questions", level: questions }));
  store.dispatch(setPlanFile(URI));
  const extras = {
    dispatch: store.dispatch,
    getState: store.getState,
    ideMessenger,
  } as any;
  const loop = () => store.getState().session.loop!;
  const bases = () =>
    (loop().autoDecisions ?? [])
      .filter((d) => d.kind === "question")
      .map((d) => d.basis);
  return { files, audits, store, ideMessenger, extras, loop, bases };
}

async function show(t: ReturnType<typeof setup>, loop: LoopState) {
  await renderWithProviders(<LoopInbox />, {
    store: t.store,
    mockIdeMessenger: t.ideMessenger,
  });
  await act(async () => {
    t.store.dispatch(setLoop(stopLoop(loop, "done", "All 1 items are done.")));
  });
  return screen.queryByTestId("loop-auto-answer-tally")?.textContent;
}

describe("questions answered for the person in the loop panel", () => {
  it("records the basis of each plan decision and shows the tally", async () => {
    const t = setup("permissive");
    await t.store.dispatch(startLoopFromPlan({ planFile: URI }));
    expect(t.bases()).toEqual(["recommended", "first", "none"]);
    expect(await show(t, t.loop())).toBe(TALLY);
  });

  it("counts a question an item asked", async () => {
    const t = setup("delegate");
    t.files[URI] = serializePlanFile({
      title: "Add retry",
      body: "",
      items: [{ id: "1", status: "pending", text: "Add a helper" }],
    });
    await t.store.dispatch(startLoopFromPlan({ planFile: URI }));
    t.store.dispatch(setLoop(startItemRun(t.loop(), "1", 0, new Date())));
    await holdQuestionImpl(
      { question: "Name?", kind: "blocking", options: ["a", "b"] },
      "c1",
      t.extras,
    );
    expect(t.bases()).toEqual(["first"]);
    expect(await show(t, t.loop())).toBe(
      "1 question answered for you, 1 of them by taking the first option",
    );
  });

  it("opens the whole list with the rule that chose each answer", async () => {
    const t = setup("permissive");
    await t.store.dispatch(startLoopFromPlan({ planFile: URI }));
    await show(t, t.loop());
    expect(screen.queryByTestId("loop-auto-answer-review")).toBeNull();
    const toggle = screen.getByRole("button", { name: "Show answers" });
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    fireEvent.click(toggle);
    expect(toggle.getAttribute("aria-expanded")).toBe("true");
    expect(
      screen.getAllByTestId("loop-auto-answer").map((a) => a.textContent),
    ).toEqual([
      "Max tries? -> 3 (first option · Questions: Permissive)",
      "Which backoff? -> jitter (recommended option · Questions: Permissive)",
      expect.stringContaining("no option, left to the agent"),
    ]);
    fireEvent.click(toggle);
    expect(screen.queryAllByTestId("loop-auto-answer")).toHaveLength(0);
  });

  it("lists high-stakes answers for review once the loop stops", async () => {
    const t = setup("delegate");
    t.files[URI] = serializePlanFile({
      title: "Add retry",
      body: "",
      items: [{ id: "1", status: "pending", text: "Add a helper" }],
      decisions: [
        {
          question: "Drop the table?",
          options: ["keep", "drop"],
          pick: "drop",
          type: "irreversible",
        },
        { question: "Name?", options: ["a", "b"], type: "detail" },
      ],
    });
    await t.store.dispatch(startLoopFromPlan({ planFile: URI }));
    expect(t.loop().autoDecisions?.[0]).toMatchObject({
      basis: "pick",
      type: "irreversible",
    });
    await renderWithProviders(<LoopInbox />, {
      store: t.store,
      mockIdeMessenger: t.ideMessenger,
    });
    await act(async () => {
      t.store.dispatch(setLoop(t.loop()));
    });
    expect(screen.queryByTestId("loop-auto-answer-review")).toBeNull();
    await act(async () => {
      t.store.dispatch(setLoop(stopLoop(t.loop(), "done", "Done.")));
    });
    const review = screen.getByTestId("loop-auto-answer-review");
    expect(review.textContent).toContain(
      "Review 1 high-stakes question answered for you",
    );
    expect(review.textContent).toContain(
      "Drop the table? -> drop (irreversible · agent's pick · Questions: Delegate)",
    );
    expect(screen.queryAllByTestId("loop-auto-decision")).toHaveLength(0);
    fireEvent.click(screen.getByRole("button", { name: "Show 1 more" }));
    expect(screen.getAllByTestId("loop-auto-answer")).toHaveLength(2);
  });

  it("shows nothing when no question was answered", async () => {
    const t = setup("cautious");
    const loop = addAutoDecision(
      createLoop(
        { items: [], updatedAt: new Date().toISOString() },
        { now: new Date(), sessionTokens: 0 },
      ),
      { kind: "plan", source: "Plan edits: Permissive", text: "Plan updated" },
    );
    expect(await show(t, loop)).toBeUndefined();
  });
});

describe("plan decisions answered at Delegate before the loop reads them", () => {
  it("are audited with their basis and recorded on the loop that starts", async () => {
    const t = setup("delegate");
    t.store.dispatch(setPolicyLevel({ area: "plan", level: "permissive" }));
    t.store.dispatch(setLoopRequested(true));
    await presentPlanImpl(ARGS, "p1", t.extras);
    expect(t.audits.map((a) => a.basis)).toEqual([
      "recommended",
      "first",
      "none",
    ]);
    expect(t.bases()).toEqual(["recommended", "first", "none"]);
    expect(t.loop().autoDecisions?.[1]).toMatchObject({
      source: "Questions: Delegate",
      text: "Auto-answered: Max tries? -> 3",
    });
    // Handed over once
    t.store.dispatch(setLoop(undefined));
    await t.store.dispatch(startLoopFromPlan({ planFile: URI }));
    expect(t.bases()).toEqual([]);
  });

  it("are recorded when the re-plan that made them is accepted", async () => {
    const t = setup("delegate");
    await t.store.dispatch(startLoopFromPlan({ planFile: URI }));
    const plan = t.store.getState().session.taskPlan!;
    t.store.dispatch(
      setLoop(
        startReplan({ ...t.loop(), autoDecisions: [] }, 0, new Date(), {
          plan,
        }),
      ),
    );
    await presentPlanImpl(ARGS, "p2", t.extras);
    t.store.dispatch(setLoop(endReplan(t.loop(), plan).loop));
    await t.store.dispatch(acceptLoopPlan());
    expect(t.bases()).toEqual(["recommended", "first", "none"]);
  });

  it("leave out an answer the person changed since", async () => {
    const t = setup("delegate");
    await presentPlanImpl(ARGS, "p3", t.extras);
    const doc = parsePlanFile(t.files[URI]);
    t.files[URI] = serializePlanFile({
      title: "Add retry",
      body: "Wrap it.",
      items: [{ id: "1", status: "pending", text: "Add a helper" }],
      decisions: doc.decisions.map((d) =>
        d.question === "Max tries?" ? { ...d, answer: "5" } : d,
      ),
    });
    await t.store.dispatch(startLoopFromPlan({ planFile: URI }));
    expect(t.bases()).toEqual(["recommended", "none"]);
  });
});
