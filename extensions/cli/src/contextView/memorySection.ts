import os from "os";

import type { ChatHistoryItem } from "core/index.js";
import {
  formatFileSize,
  isOverSessionBudget,
  SESSION_FILE_BUDGET_BYTES,
} from "core/util/sessionFile.js";
import {
  measureSessionMemory,
  MEMORY_CATEGORIES,
  type MemoryCategory,
  type SessionMemoryStats,
} from "core/util/sessionMemoryStats.js";

/**
 * The memory section of `/context` (plans/ROADMAP.md V1,
 * plans/memory-and-history.md): the bytes the whole session history holds,
 * summarised turns included, and the process's own memory. Shown in the
 * terminal only; it is not part of the record `GET /state` returns.
 *
 * It is a section here and not `/memory`, because that name is decided for
 * repository notes (V9, plans/decisions-2026-11-15.md).
 */

const LABELS: Record<MemoryCategory, string> = {
  userText: "Your messages and summaries",
  assistantText: "Replies",
  toolCalls: "Tool calls",
  toolOutput: "Tool output",
  reasoning: "Reasoning",
  images: "Images",
  contextItems: "Attached context",
};

export interface ProcessMemory {
  rss: number;
  heapUsed: number;
  external: number;
  arrayBuffers: number;
  freeMemory: number;
  totalMemory: number;
}

export interface MemoryReport {
  history: SessionMemoryStats;
  /** What the largest item is, without its text. */
  largestKind?: string;
  process: ProcessMemory;
}

export function processMemory(): ProcessMemory {
  const m = process.memoryUsage();
  return {
    rss: m.rss,
    heapUsed: m.heapUsed,
    external: m.external,
    arrayBuffers: m.arrayBuffers,
    freeMemory: os.freemem(),
    totalMemory: os.totalmem(),
  };
}

function kindOf(item: ChatHistoryItem): string {
  if (item.conversationSummary !== undefined) return "a summary";
  switch (item.message.role) {
    case "user":
      return "one of your messages";
    case "assistant":
      return item.toolCallStates?.length
        ? "a reply with tool calls"
        : "a reply";
    case "tool":
      return "a tool result";
    default:
      return "reasoning";
  }
}

export function memoryReport(
  history: readonly ChatHistoryItem[],
  proc: ProcessMemory = processMemory(),
): MemoryReport {
  // System items in the CLI's history are notices on screen
  const kept = history.filter((i) => i.message.role !== "system");
  const stats = measureSessionMemory(kept);
  return {
    history: stats,
    ...(stats.largestItem && {
      largestKind: kindOf(kept[stats.largestItem.index]),
    }),
    process: proc,
  };
}

const size = (bytes: number) =>
  bytes >= 1024 ** 3
    ? `${(bytes / 1024 ** 3).toFixed(1)} GB`
    : formatFileSize(bytes);

export function formatMemorySection(report: MemoryReport): string[] {
  const { history, process: p } = report;
  const items = `${history.items.toLocaleString("en-US")} ${history.items === 1 ? "item" : "items"}`;
  const lines = [
    `Memory: ${formatFileSize(history.totalBytes)} of text in ${items} of this session`,
  ];
  const rows = MEMORY_CATEGORIES.filter((c) => history.byCategory[c] > 0).sort(
    (a, b) => history.byCategory[b] - history.byCategory[a],
  );
  const width = Math.max(0, ...rows.map((c) => LABELS[c].length));
  for (const c of rows) {
    const bytes = history.byCategory[c];
    const p100 = (bytes / history.totalBytes) * 100;
    const share = p100 < 1 ? "<1%" : `${Math.round(p100)}%`;
    lines.push(
      `  ${LABELS[c].padEnd(width)}  ${formatFileSize(bytes).padStart(10)}  ${share.padStart(4)}`,
    );
  }
  if (history.largestItem) {
    lines.push(
      `  Largest item: ${formatFileSize(history.largestItem.bytes)}, ${report.largestKind} (item ${history.largestItem.index + 1})`,
    );
  }
  if (isOverSessionBudget(history.totalBytes)) {
    lines.push(
      `  Past the ${formatFileSize(SESSION_FILE_BUDGET_BYTES)} session budget: saving gets slower. /clear starts a new session.`,
    );
  }
  lines.push(
    `  Process: ${size(p.rss)} resident, ${size(p.heapUsed)} heap used, ${size(p.external)} external, ${size(p.arrayBuffers)} array buffers`,
  );
  if (p.totalMemory > 0) {
    lines.push(
      `  System: ${size(p.freeMemory)} free of ${size(p.totalMemory)}`,
    );
  }
  return lines;
}
