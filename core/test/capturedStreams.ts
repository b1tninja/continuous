import fs from "node:fs";
import path from "node:path";

import type { ChatMessage } from "../index.js";

/**
 * A stream captured from a real provider (refresh them as CONTRIBUTING.md,
 * "Live provider tests", says): what a client got for one request, after the
 * Bedrock converter (`chunks`, the messages `streamChat` yielded; for the text
 * format, after interceptSystemToolCalls) and, for the text format, the
 * model's raw reply (`raw`).
 */
export interface CapturedStream {
  model: string;
  scenario: string;
  source: "native" | "text";
  raw?: string;
  chunks: ChatMessage[];
}

const DIR = path.resolve(__dirname, "fixtures", "capturedStreams");

export function loadCapturedStreams(source: "native" | "text") {
  return fs
    .readFileSync(path.join(DIR, `${source}.jsonl`), "utf8")
    .trim()
    .split("\n")
    .map((line) => JSON.parse(line) as CapturedStream);
}
