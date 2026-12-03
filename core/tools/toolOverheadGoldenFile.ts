import { existsSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import type { SetMeasurement } from "./toolOverhead";
import {
  checkSection,
  snapshotSection,
  type GoldenFile,
} from "./toolOverheadGolden";

/**
 * Reads and writes toolOverheadGolden.json for the IDE and CLI tests (Z6).
 * Each test owns one section ("ide" now, "cli" when its test is wired). With WRITE_GOLDEN=1 the
 * section is rewritten from the measured lists, keeping the ceilings and the
 * relative exceptions that are set by hand; otherwise the lists are checked
 * against it and the problems are returned.
 */

export const TOOL_OVERHEAD_GOLDEN = path.join(
  __dirname,
  "toolOverheadGolden.json",
);

export function verifyToolOverheadGolden(
  section: string,
  sets: SetMeasurement[],
  file = TOOL_OVERHEAD_GOLDEN,
): string[] {
  const all: GoldenFile = existsSync(file)
    ? JSON.parse(readFileSync(file, "utf8"))
    : {};
  if (process.env.WRITE_GOLDEN === "1") {
    all[section] = snapshotSection(sets, all[section]);
    const sorted = Object.fromEntries(
      Object.entries(all).sort(([a], [b]) => (a < b ? -1 : 1)),
    );
    writeFileSync(file, JSON.stringify(sorted, null, 2) + "\n");
  }
  return checkSection(all[section], sets);
}
