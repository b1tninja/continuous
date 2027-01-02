import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import type { ChatHistoryItem } from "core";
import { hasUnloaded, unloadedEnd } from "core/util/unloadedHistory";
import { useRef } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { History } from "../../components/History";
import { pendingReveal, revealDone } from "../../redux/thunks/revealHistory";
import {
  fakeCore,
  gate,
  plainHistory,
  readRound,
} from "../../redux/thunks/unloadedHistory.fixture";
import { renderWithProviders } from "../../util/test/render";
import { Chat } from "./Chat";
import { ChatTranscript, useScrollBox } from "./ChatTranscript";
import { chatRowOffset, heightsAfterPrepend } from "./chatWindow";
import { EarlierMessages, useEarlierMessages } from "./EarlierMessages";
import { useAppSelector } from "../../redux/hooks";
import { ToolTruncateHistoryIcon } from "./ToolCallDiv/ToolTruncateHistoryIcon";

afterEach(() => {
  vi.restoreAllMocks();
  const pending = pendingReveal();
  if (pending) revealDone(pending);
});

function Control() {
  const history = useAppSelector((s) => s.session.history);
  return <EarlierMessages state={useEarlierMessages(history)} />;
}

async function mount(history: ChatHistoryItem[], ui: React.ReactElement) {
  const ctx = fakeCore(history);
  await renderWithProviders(ui, {
    store: ctx.store,
    mockIdeMessenger: ctx.messenger,
  });
  await act(async () => {
    ctx.configure();
    await ctx.open();
  });
  return ctx;
}

describe("the control for earlier messages", () => {
  it("is one control in the chat and loads the messages behind it", async () => {
    const ctx = await mount(plainHistory(), <Chat />);
    expect(screen.getAllByTestId("earlier-messages")).toHaveLength(1);
    expect(screen.getByText("14 earlier messages hidden")).toBeTruthy();
    expect(screen.getAllByText("Load earlier messages")).toHaveLength(1);
    expect(screen.queryByText("answer 3.")).toBeNull();
    expect(screen.queryByText("question 3")).toBeNull();
    expect(screen.getAllByTestId("chat-transcript-row")).toHaveLength(6);

    const g = gate();
    ctx.core.hold = g.held;
    fireEvent.click(screen.getByText("Load earlier messages"));
    expect(await screen.findByText("Loading earlier messages…")).toBeTruthy();
    expect(
      (screen.getByText("Load earlier messages") as HTMLButtonElement).disabled,
    ).toBe(true);
    await act(async () => g.release());
    expect(await screen.findByText("answer 3.")).toBeTruthy();
    expect(screen.queryByTestId("earlier-messages")).toBeNull();
    expect(screen.getAllByTestId("chat-transcript-row")).toHaveLength(20);
  }, 30_000);

  it("shows a failure and tries again", async () => {
    const ctx = await mount(plainHistory(), <Control />);
    ctx.core.failRange = true;
    fireEvent.click(screen.getByText("Load earlier messages"));
    expect((await screen.findByRole("alert")).textContent).toContain(
      "The disk is gone.",
    );
    ctx.core.failRange = false;
    fireEvent.click(screen.getByText("Try again"));
    await waitFor(() => expect(hasUnloaded(ctx.shown())).toBe(false));
  });

  it("loads one chunk, or all of a long history", async () => {
    const ctx = await mount(plainHistory(300, 501), <Control />);
    expect(screen.getByText("500 earlier messages hidden")).toBeTruthy();
    fireEvent.click(screen.getByText("Load earlier messages"));
    expect(await screen.findByText("300 earlier messages hidden")).toBeTruthy();
    fireEvent.click(screen.getByText("Load all"));
    await waitFor(() => expect(unloadedEnd(ctx.shown())).toBe(0));
  });

  it("lets find search the earlier messages", async () => {
    const ctx = await mount(plainHistory(), <Chat />);
    fireEvent.keyDown(document, { key: "f", metaKey: true });
    fireEvent.click(await screen.findByTestId("find-in-earlier"));
    await waitFor(() => expect(hasUnloaded(ctx.shown())).toBe(false));
    expect(screen.queryByTestId("find-in-earlier")).toBeNull();
  }, 30_000);
});

describe("opening a search hit", () => {
  it("loads the earlier messages around it", async () => {
    const ctx = fakeCore(plainHistory(60, 101));
    const h = ctx.messenger.responseHandlers;
    h["history/list"] = async () => [
      {
        sessionId: "s1",
        title: "Long chat",
        dateCreated: String(Date.now()),
        workspaceDirectory: "",
      },
    ];
    h["history/search"] = async ({ query }) => ({
      query,
      hits: [
        {
          sessionId: "s1",
          title: "Long chat",
          score: 1,
          matches: 1,
          snippet: "the hit",
          role: "assistant",
          index: 41,
        },
      ],
      scanned: 1,
      total: 1,
      skippedLarge: 0,
    });
    await renderWithProviders(<History />, {
      store: ctx.store,
      mockIdeMessenger: ctx.messenger,
    });
    fireEvent.change(screen.getByPlaceholderText("Search past sessions"), {
      target: { value: "needle" },
    });
    fireEvent.click(await screen.findByText("the hit", {}, { timeout: 5000 }));
    await waitFor(() =>
      expect(pendingReveal()).toMatchObject({ sessionId: "s1", index: 41 }),
    );
    expect(ctx.shown()[41].message.content).toBe("answer 20.");
  });
});

describe("trimming the chat", () => {
  it("loads earlier messages before a trim that brings them back", async () => {
    const history = plainHistory();
    history.splice(15, 0, ...readRound("c", "a.ts"));
    // The summary moves to 17; a trim at 15 drops it
    const ctx = await mount(
      history,
      <ToolTruncateHistoryIcon historyIndex={15} />,
    );
    expect(hasUnloaded(ctx.shown())).toBe(true);
    fireEvent.click(screen.getByRole("button"));
    await waitFor(() => expect(ctx.shown()).toHaveLength(17));
    expect(hasUnloaded(ctx.shown())).toBe(false);
  });
});

describe("the windowed transcript when rows are added in front", () => {
  function geometry() {
    vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockImplementation(
      function (this: HTMLElement) {
        return this.dataset.chatScroll !== undefined ? 250 : 0;
      },
    );
    vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockImplementation(
      function (this: HTMLElement) {
        return this.dataset.chatIndex !== undefined ? 100 : 0;
      },
    );
  }

  function List({
    from,
    reveal,
    onRevealed,
  }: {
    from: number;
    reveal?: { row: number; seq: number };
    onRevealed?: () => void;
  }) {
    const ref = useRef<HTMLDivElement>(null);
    const el = useScrollBox(ref);
    const items = Array.from(
      { length: 200 - from },
      (_, i) => `row-${from + i}`,
    );
    return (
      <div ref={ref} data-chat-scroll="">
        <ChatTranscript
          scrollElement={el}
          items={items}
          stickToEnd={false}
          origin={from}
          listId="s1"
          reveal={reveal}
          onRevealed={onRevealed}
          itemKey={(item) => item}
          renderItem={(item) => <span>{item}</span>}
        />
      </div>
    );
  }

  it("keeps the view on the same rows", () => {
    geometry();
    const view = render(<List from={100} />);
    const box = document.querySelector("[data-chat-scroll]") as HTMLElement;
    act(() => {
      box.scrollTop = 1000;
      box.dispatchEvent(new Event("scroll"));
    });
    expect(screen.getByText("row-110")).toBeTruthy();
    view.rerender(<List from={50} />);
    expect(box.scrollTop).toBeGreaterThan(1000 + 50 * 90);
    expect(box.scrollTop).toBeLessThan(1000 + 50 * 110);
    expect(screen.getByText("row-110")).toBeTruthy();
    expect(screen.queryByText("row-60")).toBeNull();
    expect(screen.getAllByTestId("chat-transcript-row").length).toBeLessThan(
      30,
    );
  });

  it("brings a row into view once", () => {
    geometry();
    const done = vi.fn();
    const view = render(<List from={0} />);
    expect(screen.queryByText("row-120")).toBeNull();
    view.rerender(
      <List from={0} reveal={{ row: 120, seq: 1 }} onRevealed={done} />,
    );
    expect(screen.getByText("row-120")).toBeTruthy();
    view.rerender(
      <List from={0} reveal={{ row: 120, seq: 1 }} onRevealed={done} />,
    );
    expect(done).toHaveBeenCalledTimes(1);
  });

  it("shifts measured heights", () => {
    expect(heightsAfterPrepend([10, 20], 2)).toEqual([
      undefined,
      undefined,
      10,
      20,
    ]);
    expect(chatRowOffset(3, [undefined, 10, 0], 50)).toBe(60);
  });
});
