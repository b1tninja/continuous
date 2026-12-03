import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { BUILTIN_RULES } from "./policy";

const page = readFileSync(
  path.resolve(__dirname, "../../../docs/reference/permissions-yaml.mdx"),
  "utf8",
);
const rows = page
  .split("\n")
  .filter((line) => line.trimStart().startsWith("|"));

describe("permissions-yaml.mdx builtin table", () => {
  it.each(BUILTIN_RULES.map((r) => r.id))("has a row for %s", (id) => {
    expect(rows.some((row) => row.includes(`\`${id}\``))).toBe(true);
  });
});
