#!/usr/bin/env node
// Community and privacy files must not point at the upstream company's mailboxes, and PRIVACY.md must
// not make a statement depend on a pull request. Plain Node, no install. Roadmap rows PV16, PV8 and DOC15.
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

export const FILES = [
  "CODE_OF_CONDUCT.md",
  "SECURITY.md",
  "PRIVACY.md",
  "CONTRIBUTING.md",
  "docs/package.json",
];

const UPSTREAM_MAILBOX = /[\w.+-]+@(?:continue\.dev|continuedev\.com)\b/gi;

// Wording that makes a sentence conditional on work that may not have shipped.
export const CONDITIONALS = [
  /if present in your build/i,
  /\bdepends on \[#\d+\]/i,
  /\bafter the [\w ]+ fix \(\[#\d+\]/i,
];

/** Problems in a map of file name to text; an empty list means clean. */
export function findProblems(files) {
  const problems = [];
  for (const [name, text] of Object.entries(files)) {
    for (const m of text.matchAll(UPSTREAM_MAILBOX))
      problems.push(`${name}: upstream mailbox ${m[0]}`);
    // A consent-banner library has no job on a site that sets no cookies (finding F9).
    if (name === "docs/package.json" && text.includes("@c15t/"))
      problems.push(`${name}: consent-banner dependency @c15t/`);
    if (name !== "PRIVACY.md") continue;
    for (const re of CONDITIONALS) {
      const m = re.exec(text);
      if (m) problems.push(`${name}: conditional wording "${m[0]}"`);
    }
  }
  return problems;
}

export function readFiles(root = process.cwd()) {
  const out = {};
  for (const f of FILES)
    if (existsSync(join(root, f))) out[f] = readFileSync(join(root, f), "utf8");
  return out;
}

if (process.argv[1]?.endsWith("check-community-files.mjs")) {
  const problems = findProblems(readFiles());
  for (const p of problems) console.error(p);
  if (problems.length) process.exit(1);
  console.log("community files: clean");
}
