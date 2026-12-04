import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { STUCK_THRESHOLDS } from "./stuckSignals";

const PAGE = path.resolve(
  __dirname,
  "../../docs/ide-extensions/agent/stuck-notes.mdx",
);

const KEBAB = (name: string): string =>
  name.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`);

/** The table the page must carry, generated from `STUCK_THRESHOLDS` (S14). */
function expectedTable(): string {
  const rows = Object.entries(STUCK_THRESHOLDS).map(([key, t]) => [
    `\`${KEBAB(key)}\``,
    String(t.note),
    String(t.stuck),
  ]);
  const head = ["Signal", "`note`", "`stuck`"];
  const all = [head, ...rows];
  const width = head.map((_, i) => Math.max(...all.map((r) => r[i].length)));
  const line = (r: string[]) =>
    `| ${r.map((c, i) => c.padEnd(width[i])).join(" | ")} |`;
  const rule = `| ${width.map((w) => "-".repeat(w)).join(" | ")} |`;
  return [line(head), rule, ...rows.map(line)].join("\n");
}

describe("stuck notes docs page", () => {
  const page = fs.readFileSync(PAGE, "utf8");

  it("carries the thresholds that STUCK_THRESHOLDS holds", () => {
    const m = page.match(
      /\{\/\* stuck-thresholds:start \*\/\}\n([\s\S]*?)\n\{\/\* stuck-thresholds:end \*\/\}/,
    );
    expect(m).not.toBeNull();
    expect(m![1]).toBe(expectedTable());
  });

  it("names the off switch the CLI reads", () => {
    expect(page).toContain("CONTINUE_CLI_DISABLE_STUCK_NOTES");
  });
});
