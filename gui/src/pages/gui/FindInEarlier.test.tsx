import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import type { ChatHistoryItem } from "core";
import { unloadedEnd } from "core/util/unloadedHistory";
import { useRef } from "react";
import { afterEach, describe, expect, it, onTestFinished, vi } from "vitest";
import { getAnnouncement } from "../../components/a11y/announcer";
import { useFindWidget } from "../../components/find/FindWidget";
import { useAppSelector } from "../../redux/hooks";
import {
  pendingReveal,
  revealDone,
  revealSearchHit,
} from "../../redux/thunks/revealHistory";
import {
  ask,
  fakeCore,
  gate,
  plainHistory,
  say,
} from "../../redux/thunks/unloadedHistory.fixture";
import { renderWithProviders } from "../../util/test/render";
import { Chat } from "./Chat";
import { REVEAL_MARK_MS } from "./chatReveal";
import { ChatTranscript, useScrollBox } from "./ChatTranscript";
import { revealScrollTop } from "./chatWindow";
import { RevealLoading, useEarlierMessages } from "./EarlierMessages";
import { FindInEarlier } from "./FindInEarlier";

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  const pending = pendingReveal();
  if (pending) revealDone(pending);
});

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

function withNeedles() {
  const history = plainHistory(150, 281);
  history[60] = ask("u30", "where is the needle");
  history[121] = say("a60", "the Needle is here");
  history[201] = say("a100", "another needle");
  return history;
}

function Finder({ term, exact = false }: { term: string; exact?: boolean }) {
  const history = useAppSelector((s) => s.session.history);
  const state = useEarlierMessages(history);
  return <FindInEarlier state={state} query={{ term, caseSensitive: exact }} />;
}

describe("find in earlier messages", () => {
  it("counts matches without loading, then walks back through them", async () => {
    const ctx = await mount(withNeedles(), <Finder term="needle" />);
    expect(await screen.findByText("3 earlier matches")).toBeTruthy();
    expect(ctx.core.ranges).toHaveLength(0);

    fireEvent.click(screen.getByText("3 earlier matches"));
    expect(await screen.findByText("2 earlier matches")).toBeTruthy();
    expect(unloadedEnd(ctx.shown())).toBe(194);
    expect(pendingReveal()).toMatchObject({ index: 201 });

    fireEvent.click(screen.getByText("2 earlier matches"));
    expect(await screen.findByText("1 earlier match")).toBeTruthy();
    expect(pendingReveal()).toMatchObject({ index: 121 });
    // What was found is kept for the part still hidden
    expect(ctx.core.finds).toEqual(["needle"]);
  });

  it("goes to the newest match on Enter in the chat's find", async () => {
    const proto = Range.prototype as any;
    const had = proto.getBoundingClientRect;
    proto.getBoundingClientRect = () => ({
      top: 0,
      left: 0,
      width: 10,
      height: 10,
    });
    (HTMLElement.prototype as any).scrollTo = () => {};
    onTestFinished(() => {
      proto.getBoundingClientRect = had;
      delete (HTMLElement.prototype as any).scrollTo;
    });
    const ctx = await mount(withNeedles(), <Chat />);
    fireEvent.keyDown(document, { key: "f", metaKey: true });
    const input = screen.getByPlaceholderText("Search...");
    fireEvent.change(input, { target: { value: "needle" } });
    await screen.findByText("3 earlier matches", {}, { timeout: 5000 });
    input.focus();
    fireEvent.keyDown(input, { key: "Enter" });
    await waitFor(() =>
      expect(
        document.querySelector("[data-chat-revealed]")?.textContent,
      ).toContain("another needle"),
    );
    expect(unloadedEnd(ctx.shown())).toBe(194);
  }, 30_000);

  it("says when nothing matches, honouring case", async () => {
    await mount(withNeedles(), <Finder term="NEEDLE" exact />);
    expect(await screen.findByText("No earlier matches")).toBeTruthy();
  });

  it("offers to try again after a failure", async () => {
    const ctx = fakeCore(withNeedles());
    ctx.core.failFind = true;
    await ctx.open();
    await renderWithProviders(<Finder term="needle" />, {
      store: ctx.store,
      mockIdeMessenger: ctx.messenger,
    });
    const again = await screen.findByText("Could not search. Try again");
    ctx.core.failFind = false;
    fireEvent.click(again);
    const go = await screen.findByText("3 earlier matches");
    ctx.core.failRange = true;
    fireEvent.click(go);
    const retry = await screen.findByText("Could not load. Try again");
    ctx.core.failRange = false;
    fireEvent.click(retry);
    expect(await screen.findByText("2 earlier matches")).toBeTruthy();
  });

  it("loads everything when core cannot search", async () => {
    const ctx = fakeCore(withNeedles());
    ctx.core.noFind = true;
    await ctx.open();
    await renderWithProviders(<Finder term="needle" />, {
      store: ctx.store,
      mockIdeMessenger: ctx.messenger,
    });
    fireEvent.click(await screen.findByText("Search earlier messages"));
    await waitFor(() => expect(unloadedEnd(ctx.shown())).toBe(0));
  });
});

describe("find after a jump", () => {
  function Widget({
    content,
    jump,
  }: {
    content: number;
    jump?: { row: number; seq: number };
  }) {
    const ref = useRef<HTMLDivElement>(null);
    const header = useRef<HTMLDivElement>(null);
    const { widget } = useFindWidget(
      ref,
      header,
      false,
      undefined,
      content,
      jump,
    );
    return (
      <>
        {widget}
        <div ref={ref}>
          {["needle a", "needle b", "plain", "needle c"].map((text, i) => (
            <div key={i} data-chat-index={i}>
              <span>{text}</span>
            </div>
          ))}
        </div>
      </>
    );
  }

  it("starts at the match in that row and stays there without one", async () => {
    const proto = Range.prototype as any;
    const had = proto.getBoundingClientRect;
    proto.getBoundingClientRect = function (this: Range) {
      const row = Number(
        this.startContainer.parentElement!.parentElement!.dataset.chatIndex,
      );
      return { top: row * 100, left: 0, width: 10, height: 10 };
    };
    const scrollTo = vi.fn();
    (HTMLElement.prototype as any).scrollTo = scrollTo;
    try {
      const view = render(<Widget content={3} />);
      fireEvent.keyDown(document, { key: "f", metaKey: true });
      fireEvent.change(screen.getByPlaceholderText("Search..."), {
        target: { value: "needle" },
      });
      expect(await screen.findByText("1 of 3")).toBeTruthy();
      view.rerender(<Widget content={2} jump={{ row: 1, seq: 1 }} />);
      expect(await screen.findByText("2 of 3")).toBeTruthy();
      expect(scrollTo).toHaveBeenLastCalledWith(
        expect.objectContaining({ top: 100 }),
      );
      scrollTo.mockClear();
      view.rerender(<Widget content={1} jump={{ row: 2, seq: 2 }} />);
      await screen.findByText("1 of 3");
      expect(scrollTo).not.toHaveBeenCalled();
    } finally {
      proto.getBoundingClientRect = had;
      delete (HTMLElement.prototype as any).scrollTo;
    }
  });
});

describe("jumping to a search hit in the chat", () => {
  it("shows that it loads, then marks the row", async () => {
    const ctx = await mount(plainHistory(), <Chat />);
    const g = gate();
    ctx.core.hold = g.held;
    let done: Promise<boolean>;
    act(() => {
      done = ctx.store.dispatch(revealSearchHit("s1", 7));
    });
    expect(await screen.findByTestId("reveal-loading")).toBeTruthy();
    await act(async () => {
      g.release();
      await done;
    });
    expect(screen.queryByTestId("reveal-loading")).toBeNull();
    await waitFor(() =>
      expect(
        document.querySelector("[data-chat-revealed]")?.textContent,
      ).toContain("answer 3."),
    );
    expect(getAnnouncement("polite").text).toBe("Showing the search result");
  }, 30_000);

  it("shows nothing while no jump loads", async () => {
    await mount(plainHistory(), <RevealLoading />);
    expect(screen.queryByTestId("reveal-loading")).toBeNull();
  });
});

describe("the windowed transcript around a jump", () => {
  /** Rows of 100 px in a view of 300 px, laid out one under another. */
  function geometry() {
    vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockImplementation(
      function (this: HTMLElement) {
        return this.dataset.chatScroll !== undefined ? 300 : 0;
      },
    );
    const heightOf = (el: HTMLElement) =>
      el.dataset.chatIndex !== undefined
        ? 100
        : parseFloat(el.style.height) || 0;
    vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockImplementation(
      function (this: HTMLElement) {
        return heightOf(this);
      },
    );
    vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(
      function (this: HTMLElement) {
        const box = this.parentElement;
        let top = 0;
        if (box?.dataset.chatScroll !== undefined) {
          for (const child of Array.from(box.children) as HTMLElement[]) {
            if (child === this) break;
            top += heightOf(child);
          }
          top -= box.scrollTop;
        }
        return { top, height: heightOf(this) } as DOMRect;
      },
    );
  }

  function List({
    from,
    header = 0,
    reveal,
  }: {
    from: number;
    header?: number;
    reveal?: { row: number; seq: number };
  }) {
    const ref = useRef<HTMLDivElement>(null);
    const el = useScrollBox(ref);
    const items = Array.from(
      { length: 200 - from },
      (_, i) => `row-${from + i}`,
    );
    return (
      <div ref={ref} data-chat-scroll="">
        {header > 0 && <div style={{ height: header }} />}
        <ChatTranscript
          scrollElement={el}
          items={items}
          stickToEnd={false}
          origin={from}
          listId="s1"
          reveal={reveal}
          itemKey={(item) => item}
          renderItem={(item) => <span>{item}</span>}
        />
      </div>
    );
  }

  const box = () => document.querySelector("[data-chat-scroll]") as HTMLElement;
  const topOf = (text: string) =>
    screen.getByText(text).parentElement!.getBoundingClientRect().top;

  it("keeps the place when the control above the list goes away", () => {
    geometry();
    const view = render(<List from={50} header={40} />);
    act(() => {
      box().scrollTop = 1000;
      box().dispatchEvent(new Event("scroll"));
    });
    const before = topOf("row-60");
    view.rerender(<List from={0} />);
    expect(topOf("row-60")).toBe(before);
  });

  it("centres a row and marks it for a while", async () => {
    geometry();
    vi.useFakeTimers();
    const view = render(<List from={0} header={40} />);
    view.rerender(<List from={0} header={40} reveal={{ row: 80, seq: 1 }} />);
    act(() => {
      vi.advanceTimersByTime(50);
    });
    expect(topOf("row-80")).toBe(100);
    expect(document.querySelector("[data-chat-revealed]")?.textContent).toBe(
      "row-80",
    );
    act(() => {
      vi.advanceTimersByTime(REVEAL_MARK_MS);
    });
    expect(document.querySelector("[data-chat-revealed]")).toBeNull();
  });

  it("puts a row taller than the view at the top", () => {
    expect(revealScrollTop(1000, 100, 300)).toBe(900);
    expect(revealScrollTop(1000, 400, 300)).toBe(1000);
    expect(revealScrollTop(20, 100, 300)).toBe(0);
  });
});
