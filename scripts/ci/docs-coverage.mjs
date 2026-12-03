#!/usr/bin/env node
// Docs coverage check (Track DOC, DOC8), standard library only, offline.
//
// Two lists are read from the shipped code and looked up in the docs:
//  - every CONTINUE_* / CONTINUOUS_* name that appears in shipped source (test files and fixtures
//    are not shipped: *.test.*, *.spec.*, *.vitest.*, test folders, __mocks__, smoke-api);
//  - every `continuous.*` setting under contributes.configuration in extensions/vscode/package.json.
// A name counts as documented when it appears in a docs/**/*.mdx or docs/**/*.md page, or in
// extensions/cli/README.md or README.md. A name that is not documented must be in
// scripts/ci/docs-coverage.allowlist.json with a reason, or the check fails.
// The check also fails on an allowlist entry that is now documented or no longer in the code,
// so the list can only shrink.
//
// It does not read the config.yaml schema keys (packages/config-yaml/src/schemas): those are zod
// objects with no flat list to read, and DOC8 still lists them as not started.
//
// Usage: node scripts/ci/docs-coverage.mjs [--repo <root>]
import { readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const SOURCE_DIRS = [
  "core",
  "gui/src",
  "binary/src",
  "extensions/cli/src",
  "extensions/vscode/src",
];
const SOURCE_EXT = /\.(ts|tsx|js|mjs|cjs)$/;
const NOT_SHIPPED =
  /(\.test\.|\.spec\.|\.vitest\.|\.d\.ts$|(^|\/)(node_modules|dist|out|build|test|tests|__mocks__|__tests__|smoke-api|fixtures?)(\/|$))/;
const NAME = /\bCONTINU(?:E|OUS)_[A-Z0-9]+(?:_[A-Z0-9]+)*\b/g;

function walk(dir, repo, accept, out = []) {
  let names;
  try {
    names = readdirSync(dir);
  } catch {
    return out;
  }
  for (const name of names) {
    const p = join(dir, name);
    const rel = relative(repo, p).replace(/\\/g, "/");
    if (/(^|\/)(node_modules|dist|out|build)(\/|$)/.test(rel)) continue;
    if (statSync(p).isDirectory()) walk(p, repo, accept, out);
    else if (accept(rel)) out.push(p);
  }
  return out;
}

export function envNamesInSource(repo) {
  const names = new Map();
  for (const dir of SOURCE_DIRS) {
    const files = walk(
      join(repo, dir),
      repo,
      (rel) => SOURCE_EXT.test(rel) && !NOT_SHIPPED.test(rel),
    );
    for (const f of files) {
      for (const m of readFileSync(f, "utf8").matchAll(NAME)) {
        if (m[0].endsWith("_")) continue;
        if (!names.has(m[0])) {
          names.set(m[0], relative(repo, f).replace(/\\/g, "/"));
        }
      }
    }
  }
  return names;
}

export function settingsInPackage(repo) {
  const pkg = JSON.parse(
    readFileSync(join(repo, "extensions/vscode/package.json"), "utf8"),
  );
  const conf = pkg.contributes?.configuration;
  const blocks = Array.isArray(conf) ? conf : conf ? [conf] : [];
  return blocks.flatMap((b) => Object.keys(b.properties ?? {}));
}

export function docsText(repo) {
  const files = walk(join(repo, "docs"), repo, (rel) => /\.mdx?$/.test(rel));
  for (const extra of ["README.md", "extensions/cli/README.md"]) {
    files.push(join(repo, extra));
  }
  return files.map((f) => readFileSync(f, "utf8")).join("\n");
}

export function check(repo, allowlist) {
  const docs = docsText(repo);
  const wanted = [
    ...[...envNamesInSource(repo)].map(([name, file]) => ({
      kind: "env",
      name,
      file,
    })),
    ...settingsInPackage(repo).map((name) => ({
      kind: "setting",
      name,
      file: "extensions/vscode/package.json",
    })),
  ];
  const allowed = new Map(allowlist.map((a) => [`${a.kind} ${a.name}`, a]));
  const problems = [];
  const seen = new Set();
  for (const w of wanted) {
    const key = `${w.kind} ${w.name}`;
    seen.add(key);
    const documented = docs.includes(w.name);
    if (!documented && !allowed.has(key)) {
      problems.push(`undocumented ${key} (read in ${w.file})`);
    }
    if (documented && allowed.has(key)) {
      problems.push(
        `allowlisted but documented ${key}: remove it from the allowlist`,
      );
    }
  }
  for (const [key, a] of allowed) {
    if (!seen.has(key)) {
      problems.push(
        `allowlisted but not in the code ${key}: remove it from the allowlist`,
      );
    }
    if (!a.reason) problems.push(`allowlist entry ${key} has no reason`);
  }
  return problems;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const here = dirname(fileURLToPath(import.meta.url));
  const i = process.argv.indexOf("--repo");
  const repo = resolve(i >= 0 ? process.argv[i + 1] : join(here, "..", ".."));
  const allowlist = JSON.parse(
    readFileSync(join(here, "docs-coverage.allowlist.json"), "utf8"),
  ).allowed;
  const problems = check(repo, allowlist);
  if (problems.length) {
    console.error(`docs coverage: ${problems.length} problem(s)`);
    for (const p of problems) console.error(`  ${p}`);
    process.exit(1);
  }
  console.log("docs coverage: ok");
}
