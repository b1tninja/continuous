import {
  memo,
  ReactNode,
  useCallback,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { KeptOpenScope } from "../../hooks/useKeptOpenState";
import {
  listStart,
  REVEALED_ROW_STYLE,
  settleOnRow,
  useRevealMark,
} from "./chatReveal";
import {
  chatRowOffset,
  chatWindowRange,
  heightsAfterPrepend,
  revealScrollTop,
  windowEstimate,
} from "./chatWindow";

/**
 * The scroll node's ref is attached after its children's layout effects.
 * Call this in the component that owns the ref so the element is known
 * before paint, and pass it into ChatTranscript.
 */
export function useScrollBox(
  ref: React.RefObject<HTMLDivElement | null>,
): HTMLDivElement | null {
  const [element, setElement] = useState<HTMLDivElement | null>(null);
  useLayoutEffect(() => {
    const next = ref.current;
    setElement((prev) => (prev === next ? prev : next));
  });
  return element;
}

function observeSize(el: Element, read: () => void): () => void {
  if (typeof ResizeObserver === "undefined") return () => {};
  const observer = new ResizeObserver(read);
  observer.observe(el);
  return () => observer.disconnect();
}

interface ChatTranscriptProps<T> {
  /** The scroll box, once its ref has been attached. Null until then. */
  scrollElement: HTMLDivElement | null;
  items: readonly T[];
  /** True while auto-scroll is following the latest reply. */
  stickToEnd: boolean;
  /** Mount every row (find is open and searches the rendered text). */
  suspend?: boolean;
  itemKey: (item: T, index: number) => string;
  renderItem: (item: T, index: number) => ReactNode;
  /**
   * Where `items[0]` sits in a longer list named `listId`. When it drops,
   * rows were added in front, and the view stays on what it showed.
   */
  origin?: number;
  listId?: string;
  /** A row to bring into view and mark for a moment, once per `seq`. */
  reveal?: { row: number; seq: number };
  onRevealed?: () => void;
}

/**
 * Renders only the rows near the viewport. The top and bottom spacers keep
 * the scroll height, so the person can scroll back to a turn that was
 * unmounted. The items array itself is unchanged.
 */
export function ChatTranscript<T>({
  scrollElement,
  items,
  stickToEnd,
  suspend = false,
  itemKey,
  renderItem,
  origin = 0,
  listId,
  reveal,
  onRevealed,
}: ChatTranscriptProps<T>) {
  const heights = useRef<(number | undefined)[]>([]);
  const [version, setVersion] = useState(0);
  const [scrollTop, setScrollTop] = useState(0);
  const placed = useRef({ origin, listId });
  // Rows added in front in this render, and how far that moves the view
  const prepended = useRef<number | undefined>(undefined);
  // Where the list started before those rows were added
  const startBefore = useRef<number | undefined>(undefined);
  const [viewport, setViewport] = useState(0);
  const [layoutReady, setLayoutReady] = useState(false);

  useLayoutEffect(() => {
    const el = scrollElement;
    if (!el) return;
    setLayoutReady(true);
    const read = () => {
      setViewport((prev) =>
        prev === el.clientHeight ? prev : el.clientHeight,
      );
      setScrollTop((prev) => (prev === el.scrollTop ? prev : el.scrollTop));
    };
    read();
    const onScroll = () => {
      setScrollTop((prev) => (prev === el.scrollTop ? prev : el.scrollTop));
    };
    el.addEventListener("scroll", onScroll, { passive: true });
    const stopObserving = observeSize(el, read);
    return () => {
      el.removeEventListener("scroll", onScroll);
      stopObserving();
    };
  }, [scrollElement]);

  // heights is a ref: version is what says it changed.
  const estimate = useMemo(() => windowEstimate(heights.current), [version]);
  const estimateRef = useRef(estimate);

  // Before the range is worked out, so the rows in view stay mounted
  if (placed.current.origin !== origin || placed.current.listId !== listId) {
    const added = placed.current.origin - origin;
    if (placed.current.listId === listId && added > 0) {
      heights.current = heightsAfterPrepend(heights.current, added);
      if (scrollElement && !stickToEnd) {
        prepended.current = scrollElement.scrollTop + added * estimate;
        startBefore.current = listStart(scrollElement);
      }
    }
    placed.current = { origin, listId };
  }
  const viewTop = prepended.current ?? scrollTop;

  const range = useMemo(
    () =>
      chatWindowRange({
        count: items.length,
        scrollTop: viewTop,
        // A zero viewport mounts every row. Suspend does that on purpose
        // while find is searching the rendered conversation.
        viewport: suspend ? 0 : viewport,
        heights: heights.current,
        estimate,
        stickToEnd: stickToEnd && !suspend,
      }),
    [items.length, viewTop, viewport, stickToEnd, suspend, version, estimate],
  );

  useLayoutEffect(() => {
    let top = prepended.current;
    if (top === undefined || !scrollElement) return;
    prepended.current = undefined;
    // The control above the list may have shrunk or gone. The browser's
    // own anchoring is off here, so that change is made up for here too.
    const before = startBefore.current;
    const after = before === undefined ? undefined : listStart(scrollElement);
    if (before !== undefined && after !== undefined && !suspend) {
      top = Math.max(0, top + after - before);
    }
    scrollElement.scrollTop = top;
    setScrollTop(top);
  });

  const revealed = useRef<number | undefined>(undefined);
  const [marked, markRow] = useRevealMark();
  const keyOfRow = useRef<(row: number) => string | undefined>(() => undefined);
  keyOfRow.current = (row) =>
    row < items.length ? itemKey(items[row], row) : undefined;
  useLayoutEffect(() => {
    const el = scrollElement;
    if (!reveal || !el || !layoutReady || stickToEnd) return;
    if (revealed.current === reveal.seq) return;
    revealed.current = reveal.seq;
    const top = revealScrollTop(
      (listStart(el) ?? 0) +
        chatRowOffset(reveal.row, heights.current, estimate),
      heights.current[reveal.row] ?? estimate,
      el.clientHeight,
    );
    el.scrollTop = top;
    setScrollTop(top);
    const key = keyOfRow.current(reveal.row);
    if (key !== undefined) markRow(key);
    if (suspend) {
      // Every row is mounted, and find moves on to the match in this one
      settleOnRow(el, reveal.row);
    } else {
      // Once the rows around it are mounted and measured, unless a later
      // jump came first
      requestAnimationFrame(() => {
        if (revealed.current === reveal.seq) settleOnRow(el, reveal.row);
      });
    }
    onRevealed?.();
  }, [
    reveal,
    suspend,
    scrollElement,
    layoutReady,
    stickToEnd,
    estimate,
    onRevealed,
    markRow,
  ]);

  // The browser keeps the view in place too when something above it changes
  // height (scroll anchoring). onHeight below does that itself, and with both
  // the view moved twice: each row measured for the first time shifted what
  // the person was reading by the row's height less the estimate. So the
  // browser's is off while ours is on.
  useLayoutEffect(() => {
    const el = scrollElement;
    if (!el || stickToEnd || suspend) return;
    el.style.setProperty("overflow-anchor", "none");
    return () => {
      el.style.removeProperty("overflow-anchor");
    };
  }, [scrollElement, stickToEnd, suspend]);

  // A new estimate resizes every unmeasured row above the view; keep the
  // person's place by the same amount.
  useLayoutEffect(() => {
    const before = estimateRef.current;
    estimateRef.current = estimate;
    const el = scrollElement;
    if (!el || before === estimate || stickToEnd || suspend) return;
    let top = 0;
    let unmeasured = 0;
    for (let i = 0; i < items.length; i++) {
      const h = heights.current[i];
      if (top >= el.scrollTop) break;
      top += h === undefined ? before : h;
      if (h === undefined && top <= el.scrollTop) unmeasured++;
    }
    el.scrollTop += (estimate - before) * unmeasured;
  }, [estimate, scrollElement, stickToEnd, suspend, items.length]);

  const onHeight = useCallback(
    (index: number, height: number) => {
      const prevMeasured = heights.current[index];
      if (prevMeasured === height) return;
      const prev =
        prevMeasured === undefined ? estimateRef.current : prevMeasured;
      heights.current[index] = height;
      const el = scrollElement;
      if (prepended.current !== undefined) {
        // Rows measure before the view is moved for the rows added in front
        if (
          chatRowOffset(index, heights.current, estimateRef.current) <
          prepended.current
        ) {
          prepended.current += height - prev;
        }
      } else if (el && !stickToEnd && !suspend) {
        let top = 0;
        for (let i = 0; i < index; i++) {
          const measured = heights.current[i];
          top += measured === undefined ? estimateRef.current : measured;
        }
        if (top < el.scrollTop) el.scrollTop += height - prev;
      }
      setVersion((v) => v + 1);
    },
    [scrollElement, stickToEnd, suspend],
  );

  useLayoutEffect(() => {
    if (!layoutReady || suspend || !stickToEnd) return;
    const el = scrollElement;
    if (!el || el.scrollHeight <= el.clientHeight) return;
    el.scrollTop = el.scrollHeight;
  }, [
    layoutReady,
    suspend,
    stickToEnd,
    range.start,
    range.end,
    range.top,
    items.length,
    scrollElement,
  ]);

  // Before the scroll box has been measured, keep a single spacer instead of
  // mounting every row. The measurement effect runs before paint.
  if (!layoutReady && !suspend) {
    return (
      <div
        aria-hidden
        data-testid="chat-window-spacer"
        style={{ height: items.length * estimate }}
      />
    );
  }

  const rows: ReactNode[] = [];
  for (let index = range.start; index < range.end; index++) {
    const item = items[index];
    const key = itemKey(item, index);
    rows.push(
      <MeasuredRow
        key={key}
        rowKey={key}
        index={index}
        item={item}
        renderItem={renderItem}
        onHeight={onHeight}
        marked={key === marked}
      />,
    );
  }

  return (
    <>
      {range.top > 0 && (
        <div
          aria-hidden
          data-testid="chat-window-spacer"
          data-edge="top"
          style={{ height: range.top }}
        />
      )}
      {rows}
      {range.bottom > 0 && (
        <div
          aria-hidden
          data-testid="chat-window-spacer"
          data-edge="bottom"
          style={{ height: range.bottom }}
        />
      )}
    </>
  );
}

interface MeasuredRowProps<T> {
  rowKey: string;
  index: number;
  item: T;
  renderItem: (item: T, index: number) => ReactNode;
  onHeight: (index: number, height: number) => void;
  marked?: boolean;
}

function MeasuredRowInner<T>({
  rowKey,
  index,
  item,
  renderItem,
  onHeight,
  marked,
}: MeasuredRowProps<T>) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const read = () => {
      // offsetHeight 0 is a real empty row (a tool message that draws nothing).
      onHeight(index, el.offsetHeight);
    };
    read();
    return observeSize(el, read);
  }, [index, onHeight]);
  return (
    <div
      ref={ref}
      data-testid="chat-transcript-row"
      data-chat-index={index}
      data-chat-revealed={marked ? "" : undefined}
      style={marked ? REVEALED_ROW_STYLE : undefined}
    >
      {/* What the person opened in this row outlives its unmount */}
      <KeptOpenScope id={rowKey}>{renderItem(item, index)}</KeptOpenScope>
    </div>
  );
}

// A scroll or a measured height renders the transcript again, several times
// for one step. The rows are the same unless the owner rendered, which is
// when renderItem changes, so they are not rendered again for those.
const MeasuredRow = memo(MeasuredRowInner) as typeof MeasuredRowInner;
