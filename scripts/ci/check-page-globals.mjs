#!/usr/bin/env node
// Fails when a file the chat webview bundles uses `process` or `Buffer` without
// asking first whether the page has it.
//
// The page is a browser build: it has no `process` and no `Buffer`. Code that
// reads `process.platform` throws "process is not defined" there and nowhere
// else (the unit tests run in Node), which is how `KeyboardShortcuts` broke the
// chat page. The accepted way to use one is to test for it:
//
//   if (typeof process !== "undefined") { ... process.platform ... }
//
// A use counts as guarded when the function (or file) that holds it also holds
// a `typeof process` / `typeof Buffer` test. This is a blunt rule on purpose:
// it catches the unguarded read that nothing else catches, and a place the page never
// reaches goes in scripts/ci/page-globals.baseline.json with
// the reason, in the pull request that adds it.
//
// The files checked are the core/ files a webview build loads
// (scripts/ci/webview-page-graph.mjs), not a list written by hand.
//
// Usage:
//   node scripts/ci/check-page-globals.mjs             build gui, check
//   node scripts/ci/check-page-globals.mjs --files F   check the files listed in JSON file F
//   node scripts/ci/check-page-globals.mjs --update    rewrite the baseline
import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, "..", "..");
export const BASELINE_FILE = path.join(HERE, "page-globals.baseline.json");
export const GLOBALS = ["process", "Buffer"];

const ts = createRequire(path.join(ROOT, "core", "package.json"))("typescript");

const slash = (p) => p.replace(/\\/g, "/");

/** True when `node` is where the name `id` is read as a value of the global. */
function isGlobalValueUse(node) {
  const p = node.parent;
  if (!p) return false;
  // x.process, { process: 1 }, `process` as a declared name
  if (ts.isPropertyAccessExpression(p) && p.name === node) return false;
  if (ts.isQualifiedName(p)) return false;
  if (ts.isPropertyAssignment(p) && p.name === node) return false;
  if (ts.isPropertySignature(p) || ts.isMethodSignature(p)) return false;
  if (
    (ts.isPropertyDeclaration(p) ||
      ts.isMethodDeclaration(p) ||
      ts.isVariableDeclaration(p) ||
      ts.isParameter(p) ||
      ts.isBindingElement(p) ||
      ts.isFunctionDeclaration(p) ||
      ts.isImportSpecifier(p) ||
      ts.isExportSpecifier(p)) &&
    p.name === node
  )
    return false;
  // Buffer as a type: `x: Buffer`
  if (ts.isTypeReferenceNode(p)) return false;
  // `typeof process` is the test itself
  if (ts.isTypeOfExpression(p)) return false;
  if (ts.isTypeQueryNode(p)) return false;
  return true;
}

function isFunctionLike(node) {
  return (
    ts.isFunctionDeclaration(node) ||
    ts.isFunctionExpression(node) ||
    ts.isArrowFunction(node) ||
    ts.isMethodDeclaration(node) ||
    ts.isConstructorDeclaration(node) ||
    ts.isGetAccessor(node) ||
    ts.isSetAccessor(node)
  );
}

/** Whether `scope` holds a `typeof <name>` test. */
function hasTypeofTest(scope, name) {
  let found = false;
  const visit = (n) => {
    if (found) return;
    if (
      ts.isTypeOfExpression(n) &&
      ts.isIdentifier(n.expression) &&
      n.expression.text === name
    ) {
      found = true;
      return;
    }
    ts.forEachChild(n, visit);
  };
  visit(scope);
  return found;
}

/**
 * Unguarded uses in one source text: [{ name, line }]. Pure, for tests.
 * A use is guarded when its enclosing function, or the file, tests for it.
 */
export function unguardedUses(text, fileName = "file.ts") {
  const sf = ts.createSourceFile(
    fileName,
    text,
    ts.ScriptTarget.Latest,
    true,
    fileName.endsWith("x") ? ts.ScriptKind.TSX : ts.ScriptKind.TS,
  );
  const out = [];
  const visit = (node) => {
    if (
      ts.isIdentifier(node) &&
      GLOBALS.includes(node.text) &&
      isGlobalValueUse(node)
    ) {
      let scope = node.parent;
      let guarded = false;
      while (scope) {
        if (isFunctionLike(scope) && hasTypeofTest(scope, node.text)) {
          guarded = true;
          break;
        }
        scope = scope.parent;
      }
      if (!guarded && !hasTypeofTest(sf, node.text)) {
        const { line } = sf.getLineAndCharacterOfPosition(node.getStart(sf));
        out.push({ name: node.text, line: line + 1 });
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return out;
}

/** Per file: the unguarded uses, skipping test files. */
export function scan(files, root = ROOT) {
  const found = [];
  for (const file of files) {
    const rel = slash(file);
    if (/\.(test|spec|vitest)\.tsx?$/.test(rel) || rel.endsWith(".d.ts"))
      continue;
    const full = path.resolve(root, rel);
    if (!fs.existsSync(full)) continue;
    const uses = unguardedUses(fs.readFileSync(full, "utf8"), full);
    for (const name of new Set(uses.map((u) => u.name))) {
      found.push({
        file: rel,
        name,
        lines: uses.filter((u) => u.name === name).map((u) => u.line),
      });
    }
  }
  return found.sort(
    (a, b) => a.file.localeCompare(b.file) || a.name.localeCompare(b.name),
  );
}

/** Findings not covered by a baseline entry `{ file, name, why }`. */
export function compare(found, baseline) {
  const known = new Set(baseline.map((e) => `${e.file}\u0000${e.name}`));
  return found.filter((f) => !known.has(`${f.file}\u0000${f.name}`));
}

export function message(added) {
  const lines = added.map(
    (f) =>
      `  ${f.file}  uses ${f.name} (line ${f.lines.join(", ")}) with no \`typeof ${f.name}\` test`,
  );
  return [
    `The chat page bundles ${added.length === 1 ? "this file" : "these files"} and has no \`process\` or \`Buffer\`:`,
    ...lines,
    'Test for the global (`typeof process !== "undefined"`) or stop using it. If the page never reaches the code, add the file to scripts/ci/page-globals.baseline.json with the reason.',
  ].join("\n");
}

function readBaseline() {
  return JSON.parse(fs.readFileSync(BASELINE_FILE, "utf8")).entries ?? [];
}

async function main(argv) {
  const i = argv.indexOf("--files");
  let files;
  if (i >= 0) {
    files = JSON.parse(fs.readFileSync(argv[i + 1], "utf8"));
  } else {
    const { pageCoreFiles } = await import("./webview-page-graph.mjs");
    files = await pageCoreFiles();
  }
  const found = scan(files);
  if (argv.includes("--update")) {
    const old = new Map(
      readBaseline().map((e) => [`${e.file}\u0000${e.name}`, e.why]),
    );
    const entries = found.map((f) => ({
      file: f.file,
      name: f.name,
      why:
        old.get(`${f.file}\u0000${f.name}`) ??
        "Unreviewed: found by the scan; whether the page reaches it is not checked.",
    }));
    const comment =
      "Files the chat webview bundles that use `process` or `Buffer` with no `typeof` test (scripts/ci/check-page-globals.mjs). Each entry needs the reason the page never reaches it, or it is a bug to fix. Regenerate with --update after fixing one.";
    fs.writeFileSync(
      BASELINE_FILE,
      JSON.stringify({ comment, entries }, null, 2) + "\n",
    );
    console.log(`wrote ${entries.length} entries to ${BASELINE_FILE}`);
    return 0;
  }
  const added = compare(found, readBaseline());
  if (added.length > 0) {
    console.error(message(added));
    return 1;
  }
  console.log(
    `page globals: ${files.length} bundled files, ${found.length} accepted in the baseline, none new.`,
  );
  return 0;
}

if (
  process.argv[1] &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  main(process.argv.slice(2)).then(
    (code) => process.exit(code),
    (e) => {
      console.error(e);
      process.exit(2);
    },
  );
}
