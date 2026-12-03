import { readFileSync } from "fs";
import path from "path";

import { describe, expect, it } from "vitest";

import {
  CORE_TO_WEBVIEW_PASS_THROUGH,
  WEBVIEW_TO_CORE_PASS_THROUGH,
} from "./passThrough";

const KOTLIN = path.join(
  __dirname,
  "..",
  "..",
  "extensions",
  "intellij",
  "src",
  "main",
  "kotlin",
  "com",
  "github",
  "continuedev",
  "continueintellijextension",
  "constants",
  "MessageTypes.kt",
);

/** The quoted names inside `val <name> = listOf( ... )`, comments dropped. */
function kotlinList(source: string, name: string): string[] {
  const start = source.indexOf(`val ${name} = listOf(`);
  if (start < 0) throw new Error(`${name} not found in MessageTypes.kt`);
  const end = source.indexOf("\n        )", start);
  const body = source
    .slice(start, end)
    .split("\n")
    .map((line) => line.replace(/\/\/.*$/, ""))
    .join("\n");
  return [...body.matchAll(/"([^"]+)"/g)].map((m) => m[1]);
}

/**
 * The JetBrains plugin keeps its own copy of the pass-through lists
 * (`MessageTypes.kt`, "make a corresponding update in
 * core/protocol/passThrough.ts"). A type missing from the Kotlin list is
 * never forwarded to core, so the feature silently does nothing in
 * JetBrains: every type core passes through must be in the Kotlin list. A
 * Kotlin entry core no longer has is harmless and is not checked.
 */
describe("the JetBrains pass-through lists match core's", () => {
  const source = readFileSync(KOTLIN, "utf8");

  it("webview to core", () => {
    const kt = new Set(kotlinList(source, "PASS_THROUGH_TO_CORE"));
    const core = new Set<string>(WEBVIEW_TO_CORE_PASS_THROUGH);
    expect([...core].filter((t) => !kt.has(t)).sort()).toEqual([]);
  });

  it("core to webview", () => {
    const kt = new Set(kotlinList(source, "PASS_THROUGH_TO_WEBVIEW"));
    const core = new Set<string>(CORE_TO_WEBVIEW_PASS_THROUGH);
    expect([...core].filter((t) => !kt.has(t)).sort()).toEqual([]);
  });
});
