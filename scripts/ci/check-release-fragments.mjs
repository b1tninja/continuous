#!/usr/bin/env node
// Release-note fragments follow the README in .github/release-notes/unreleased
// (CI5, the headings part). Plain Node, no install.
//   node scripts/ci/check-release-fragments.mjs [fragmentsDir]
// A fragment may only use the headings New, Behaviour changes, Removed and Fixes, each
// at most once, must hold at least one bullet, may have no text before its first
// heading, and may only hold bullets (with indented continuation lines) under them.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

export const SECTIONS = ["New", "Behaviour changes", "Removed", "Fixes"];

/** Problems in one fragment's text: [{line, message}]. */
export function checkFragment(text) {
  const out = [];
  const seen = new Set();
  let section = null;
  let bullets = 0;
  text.split(/\r?\n/).forEach((raw, i) => {
    const line = i + 1;
    const heading = /^(#{1,6}) (.+?)\s*$/.exec(raw);
    if (heading) {
      const name = heading[2];
      if (heading[1] !== "##" || !SECTIONS.includes(name)) {
        out.push({
          line,
          message: `heading "${raw.trim()}" is not one of: ${SECTIONS.join(", ")}`,
        });
        section = name; // keep reading its bullets without a second finding
      } else if (seen.has(name)) {
        out.push({ line, message: `heading "${name}" appears twice` });
      } else {
        seen.add(name);
        section = name;
      }
      return;
    }
    if (raw.trim() === "") return;
    if (section === null) {
      out.push({ line, message: "text outside a section heading" });
    } else if (/^- \S/.test(raw)) {
      bullets++;
    } else if (!/^\s+\S/.test(raw)) {
      out.push({
        line,
        message:
          "content under a heading must be a bullet or an indented continuation",
      });
    }
  });
  if (bullets === 0)
    out.push({ line: 1, message: "no bullet under any heading" });
  return out;
}

/** Findings for every fragment in `dir`: [{file, line, message}]. */
export function check(dir) {
  const out = [];
  if (!fs.existsSync(dir)) return out;
  for (const f of fs.readdirSync(dir).sort()) {
    if (!f.endsWith(".md") || f === "README.md") continue;
    for (const p of checkFragment(fs.readFileSync(path.join(dir, f), "utf8"))) {
      out.push({ file: f, ...p });
    }
  }
  return out;
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  const root = path.resolve(
    path.dirname(fileURLToPath(import.meta.url)),
    "../..",
  );
  const dir =
    process.argv[2] ?? path.join(root, ".github/release-notes/unreleased");
  const findings = check(dir);
  for (const f of findings) console.error(`${f.file}:${f.line}: ${f.message}`);
  console.log(`${findings.length} finding(s)`);
  process.exit(findings.length ? 1 : 0);
}
