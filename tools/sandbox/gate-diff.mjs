#!/usr/bin/env node
// Prints what changed between two sandbox gate results (SB16): new failures, new waivers, test ids
// added or removed, and the pass count. A shrinking matrix shows as removed ids and a lower total.
//   node tools/sandbox/gate-diff.mjs release-gates/<old>.json release-gates/<new>.json
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

const byId = (result) => new Map((result.results ?? []).map((r) => [r.id, r]));

/** The difference between two gate results, as data. */
export function diffGates(older, newer) {
  const a = byId(older);
  const b = byId(newer);
  const added = [...b.keys()].filter((id) => !a.has(id)).sort();
  const removed = [...a.keys()].filter((id) => !b.has(id)).sort();
  const newFailures = [...b.values()]
    .filter((r) => r.status === "fail" && a.get(r.id)?.status !== "fail")
    .map((r) => r.id)
    .sort();
  const oldWaivers = new Set(older.waivers ?? []);
  const newWaivers = (newer.waivers ?? [])
    .filter((id) => !oldWaivers.has(id))
    .sort();
  return {
    added,
    removed,
    newFailures,
    newWaivers,
    pass: { before: older.summary?.pass ?? 0, after: newer.summary?.pass ?? 0 },
    total: { before: a.size, after: b.size },
  };
}

/** The diff as plain text for a release pull request. */
export function formatDiff(d) {
  const list = (title, ids) =>
    `${title}: ${ids.length ? ids.join(", ") : "none"}`;
  const lines = [
    `pass count: ${d.pass.before} -> ${d.pass.after}`,
    `tests: ${d.total.before} -> ${d.total.after}`,
    list("new failures", d.newFailures),
    list("new waivers", d.newWaivers),
    list("test ids added", d.added),
    list("test ids removed", d.removed),
  ];
  if (d.total.after < d.total.before) lines.push("WARNING: the matrix shrank");
  return lines.join("\n");
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  const [oldPath, newPath] = process.argv.slice(2);
  if (!oldPath || !newPath) {
    console.error("usage: gate-diff.mjs <old.json> <new.json>");
    process.exit(2);
  }
  const read = (p) => JSON.parse(readFileSync(p, "utf8"));
  console.log(formatDiff(diffGates(read(oldPath), read(newPath))));
}
