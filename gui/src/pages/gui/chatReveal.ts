import { useCallback, useEffect, useState } from "react";
import { revealScrollTop } from "./chatWindow";

/** How long a row the chat jumped to stays marked. */
export const REVEAL_MARK_MS = 3_000;

/**
 * Marks a jumped-to row. An inset outline takes no room, and the tint is
 * faint so that find's own highlight in the row still shows.
 */
export const REVEALED_ROW_STYLE = {
  outline: "2px solid var(--vscode-focusBorder, #3a6db3)",
  outlineOffset: "-2px",
  borderRadius: "4px",
  backgroundColor:
    "color-mix(in srgb, var(--vscode-focusBorder, #3a6db3) 12%, transparent)",
};

/**
 * Where the list starts in the scroll box's content: below the box's
 * padding and whatever is shown above the list. Undefined with no rows.
 */
export function listStart(box: HTMLElement): number | undefined {
  for (const child of Array.from(box.children) as HTMLElement[]) {
    const { edge, chatIndex } = child.dataset;
    if (edge !== "top" && chatIndex === undefined) continue;
    if (edge !== "top" && chatIndex !== "0") return undefined;
    return contentTop(box, child);
  }
  return undefined;
}

function contentTop(box: HTMLElement, el: HTMLElement): number {
  return (
    el.getBoundingClientRect().top -
    box.getBoundingClientRect().top -
    box.clientTop +
    box.scrollTop
  );
}

/** Moves the view to a mounted row by where it is drawn. */
export function settleOnRow(box: HTMLElement, row: number): void {
  const el = box.querySelector<HTMLElement>(`[data-chat-index="${row}"]`);
  if (!el) return;
  const height = el.getBoundingClientRect().height;
  if (height <= 0) {
    el.scrollIntoView?.({ block: "center" });
    return;
  }
  box.scrollTop = revealScrollTop(
    contentTop(box, el),
    height,
    box.clientHeight,
  );
}

/** The key of the row marked after a jump, for a few seconds. */
export function useRevealMark(): [string | undefined, (key: string) => void] {
  const [mark, setMark] = useState<{ key: string }>();
  const markRow = useCallback((key: string) => setMark({ key }), []);
  useEffect(() => {
    if (!mark) return;
    const timer = setTimeout(() => setMark(undefined), REVEAL_MARK_MS);
    return () => clearTimeout(timer);
  }, [mark]);
  return [mark?.key, markRow];
}
