import { describe, expect, it } from "vitest";
import {
  CHAT_WINDOW_ESTIMATE_PX,
  chatWindowRange,
  windowEstimate,
} from "./chatWindow";

const flat = (count: number, height: number) =>
  Array.from({ length: count }, () => height);

describe("chatWindowRange", () => {
  it("mounts everything until the box has a height", () => {
    const range = chatWindowRange({
      count: 40,
      scrollTop: 0,
      viewport: 0,
      heights: flat(40, 100),
    });
    expect(range).toMatchObject({ start: 0, end: 40, top: 0, bottom: 0 });
  });

  it("mounts a short conversation in full", () => {
    const range = chatWindowRange({
      count: 2,
      scrollTop: 0,
      viewport: 500,
      heights: flat(2, 100),
    });
    expect(range).toMatchObject({
      start: 0,
      end: 2,
      top: 0,
      bottom: 0,
      total: 200,
    });
  });

  it("drops rows above and below a scrolled viewport", () => {
    const range = chatWindowRange({
      count: 20,
      scrollTop: 1000,
      viewport: 250,
      heights: flat(20, 100),
      estimate: 100,
      overscan: 1,
    });
    expect(range.start).toBe(9);
    expect(range.end).toBe(14);
    expect(range.top).toBe(900);
    expect(range.bottom).toBe(600);
    expect(range.top + (range.end - range.start) * 100 + range.bottom).toBe(
      range.total,
    );
    expect(range.end - range.start).toBeLessThan(20);
  });

  it("follows the end while the reply is streaming", () => {
    const range = chatWindowRange({
      count: 20,
      scrollTop: 0,
      viewport: 250,
      heights: flat(20, 100),
      estimate: 100,
      overscan: 1,
      stickToEnd: true,
    });
    expect(range.end).toBe(20);
    expect(range.start).toBe(15);
    expect(range.bottom).toBe(0);
    expect(range.top).toBe(1500);
  });

  it("uses a measured empty row as zero height without stalling the scan", () => {
    const heights = [100, 0, 0, 100, 100];
    const range = chatWindowRange({
      count: heights.length,
      scrollTop: 0,
      viewport: 150,
      heights,
      estimate: 100,
      overscan: 0,
    });
    expect(range.start).toBe(0);
    expect(range.end).toBeLessThan(heights.length);
    expect(range.total).toBe(300);
    expect(range.top + range.bottom).toBeGreaterThan(0);
  });
});

describe("windowEstimate", () => {
  it("keeps the fixed estimate until enough rows are measured", () => {
    expect(windowEstimate(undefined)).toBe(CHAT_WINDOW_ESTIMATE_PX);
    expect(windowEstimate([200, 200, 200, 200])).toBe(CHAT_WINDOW_ESTIMATE_PX);
  });

  it("uses the average of measured rows, in 8 px steps, leaving out empty rows", () => {
    expect(windowEstimate([60, 0, 62, 58, 61, 59, undefined, 60])).toBe(64);
    expect(windowEstimate([61, 62, 59, 60, 63])).toBe(64);
  });

  it("stays inside 24 to 400 px", () => {
    expect(windowEstimate(flat(10, 5))).toBe(24);
    expect(windowEstimate(flat(10, 5000))).toBe(400);
  });

  it("mounts fewer rows for a jump into unmeasured rows when rows are tall", () => {
    // 1,000 rows, the first 20 measured at 200 px; a jump lands far below.
    const heights: (number | undefined)[] = flat(20, 200);
    const jump = { count: 1000, scrollTop: 90000, viewport: 400, heights };
    const fixed = chatWindowRange({
      ...jump,
      estimate: CHAT_WINDOW_ESTIMATE_PX,
    });
    const learned = chatWindowRange(jump);
    expect(learned.end - learned.start).toBeLessThan(fixed.end - fixed.start);
  });
});
