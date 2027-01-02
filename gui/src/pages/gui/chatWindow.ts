/**
 * Which transcript rows stay mounted.
 *
 * This is the webview's scroll memory: rows far from the viewport are not
 * rendered, so a long chat does not keep every message node in the DOM. The
 * conversation stays in Redux and on disk; scrolling back mounts those rows
 * again. It is not the prompt-token ageing in core/util/contextAgeing.ts.
 */

export const CHAT_WINDOW_ESTIMATE_PX = 96;
export const CHAT_WINDOW_OVERSCAN = 4;
/** Measured rows needed before their average replaces the fixed estimate. */
export const CHAT_WINDOW_MIN_SAMPLES = 5;
const ESTIMATE_STEP_PX = 8;

export interface ChatWindowRange {
  /** Inclusive index of the first mounted row. */
  start: number;
  /** Exclusive index after the last mounted row. */
  end: number;
  /** Height of the unmounted rows above the window, in px. */
  top: number;
  /** Height of the unmounted rows below the window, in px. */
  bottom: number;
  total: number;
}

export interface ChatWindowInput {
  count: number;
  scrollTop: number;
  viewport: number;
  /** Measured row heights. Missing, or non-positive, means "not measured yet". */
  heights?: readonly (number | undefined)[];
  estimate?: number;
  overscan?: number;
  /** Pin the window to the last rows (the person is following the reply). */
  stickToEnd?: boolean;
}

/**
 * The height assumed for a row that has not been measured: the average of the
 * rows measured so far, rounded to 8 px so that it does not change with every
 * new measurement (each change moves the spacer above the window). Fewer than
 * CHAT_WINDOW_MIN_SAMPLES positive measurements keep the fixed estimate.
 * Rows measured as 0 are left out; they say nothing about a row that has text.
 */
export function windowEstimate(
  heights: readonly (number | undefined)[] | undefined,
): number {
  if (!heights) return CHAT_WINDOW_ESTIMATE_PX;
  let sum = 0;
  let n = 0;
  for (const h of heights) {
    if (h !== undefined && h > 0) {
      sum += h;
      n++;
    }
  }
  if (n < CHAT_WINDOW_MIN_SAMPLES) return CHAT_WINDOW_ESTIMATE_PX;
  const rounded = Math.round(sum / n / ESTIMATE_STEP_PX) * ESTIMATE_STEP_PX;
  return Math.min(400, Math.max(24, rounded));
}

function sizeAt(
  heights: readonly (number | undefined)[] | undefined,
  index: number,
  estimate: number,
): number {
  const measured = heights?.[index];
  // 0 is a real measurement (a tool row that renders nothing). Undefined is not.
  if (measured === undefined) return estimate;
  return measured > 0 ? measured : 0;
}

function prefixSums(
  count: number,
  heightAt: (index: number) => number,
): number[] {
  const prefix = new Array<number>(count + 1);
  prefix[0] = 0;
  for (let i = 0; i < count; i++) prefix[i + 1] = prefix[i] + heightAt(i);
  return prefix;
}

/** Where row `index` starts, in px from the top of the list. */
export function chatRowOffset(
  index: number,
  heights: readonly (number | undefined)[] | undefined,
  estimate: number,
): number {
  let top = 0;
  for (let i = 0; i < index; i++) top += sizeAt(heights, i, estimate);
  return top;
}

/**
 * The measured heights after `added` rows were put in front of the list.
 * The new rows are not measured yet.
 */
export function heightsAfterPrepend(
  heights: readonly (number | undefined)[],
  added: number,
): (number | undefined)[] {
  return [...new Array<number | undefined>(Math.max(0, added)), ...heights];
}

/**
 * The scroll position that shows a row: in the middle of the view when it
 * fits, else with its top at the top of the view.
 */
export function revealScrollTop(
  rowTop: number,
  rowHeight: number,
  viewport: number,
): number {
  if (viewport <= 0 || rowHeight >= viewport) return Math.max(0, rowTop);
  return Math.max(0, rowTop - (viewport - rowHeight) / 2);
}

const EMPTY: ChatWindowRange = {
  start: 0,
  end: 0,
  top: 0,
  bottom: 0,
  total: 0,
};

/**
 * The mounted slice of a variable-height list. A viewport of 0 (the box has
 * not been laid out, as in unit tests that do not set a height) mounts
 * everything, so callers that cannot measure still show the conversation.
 */
export function chatWindowRange(input: ChatWindowInput): ChatWindowRange {
  const count = input.count;
  if (count <= 0) return EMPTY;
  const estimate = input.estimate ?? windowEstimate(input.heights);
  const overscan = input.overscan ?? CHAT_WINDOW_OVERSCAN;
  const heightAt = (index: number) => sizeAt(input.heights, index, estimate);
  const prefix = prefixSums(count, heightAt);
  const total = prefix[count];
  const viewport = input.viewport;

  if (viewport <= 0 || total <= viewport) {
    return { start: 0, end: count, top: 0, bottom: 0, total };
  }

  if (input.stickToEnd) {
    const need = viewport + overscan * estimate;
    let start = count;
    // Largest start whose rows still cover the viewport and the overscan.
    while (start > 0 && total - prefix[start] < need) start--;
    start = Math.max(0, start - overscan);
    return {
      start,
      end: count,
      top: prefix[start],
      bottom: 0,
      total,
    };
  }

  const from = Math.max(0, input.scrollTop);
  const viewStart = Math.max(0, from - overscan * estimate);
  const viewEnd = from + viewport + overscan * estimate;
  let start = 0;
  while (start < count && prefix[start + 1] <= viewStart) start++;
  let end = start;
  // Height 0 still advances the index, so a run of empty tool rows cannot
  // stall the scan. Once a row starts at or past viewEnd, stop.
  while (end < count && prefix[end] < viewEnd) end++;
  return {
    start,
    end,
    top: prefix[start],
    bottom: total - prefix[end],
    total,
  };
}
