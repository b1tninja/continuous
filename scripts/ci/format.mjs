#!/usr/bin/env node
// The one way to run prettier here (plans/research/test-quality-strategy.md, ledger F13).
// Plain Node, no install. It refuses to run, and says why, when
//   - the prettier or prettier-plugin-tailwindcss in node_modules is not the version
//     package-lock.json names, or is missing, or
//   - a gui file is to be formatted and gui/node_modules does not exist (the Tailwind plugin
//     loads gui's Tailwind config, and without it sorts classes differently).
// Usage: node scripts/ci/format.mjs [--check | --write] [files...]
// With no files it covers the whole tree, the same set `npm run format:check` used to.
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { dirname, isAbsolute, join, relative, sep } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const PACKAGES = ["prettier", "prettier-plugin-tailwindcss"];
const ALL_FILES = "**/*.{js,jsx,ts,tsx,json,css,md}";

/** The version the lockfile names for each package, or undefined when it names none. */
export function lockedVersions(lockText) {
  const packages = JSON.parse(lockText).packages ?? {};
  return Object.fromEntries(
    PACKAGES.map((name) => [name, packages[`node_modules/${name}`]?.version]),
  );
}

/** True when formatting these files needs gui/node_modules (no files means the whole tree). */
export function needsGuiModules(files) {
  if (files.length === 0) return true;
  return files.some((f) => {
    const p = f.split(sep).join("/").replaceAll("\\", "/").replace(/^\.\//, "");
    return p === "gui" || p.startsWith("gui/") || p.includes("*");
  });
}

/**
 * Problems for one state.
 *  locked / installed: {package: version | undefined}; guiModules: gui/node_modules exists.
 */
export function problems({ locked, installed, guiModules, files = [] }) {
  const out = [];
  for (const name of PACKAGES) {
    if (!locked[name]) {
      out.push(`package-lock.json names no ${name}`);
    } else if (!installed[name]) {
      out.push(`${name} is not installed in node_modules (run \`npm ci\`)`);
    } else if (installed[name] !== locked[name]) {
      out.push(
        `${name} ${installed[name]} is installed but package-lock.json names ${locked[name]} (run \`npm ci\`)`,
      );
    }
  }
  if (!guiModules && needsGuiModules(files)) {
    out.push(
      "gui/node_modules is missing, and the Tailwind plugin needs it to sort gui classes (run `cd gui && npm ci --ignore-scripts`)",
    );
  }
  return out;
}

/** The arguments passed to prettier for a mode and a file list. */
export function prettierArgs(mode, files) {
  const base = [mode === "write" ? "--write" : "--check"];
  if (files.length > 0) return [...base, ...files];
  return [
    ...base,
    ALL_FILES,
    "--ignore-path",
    ".gitignore",
    "--ignore-path",
    ".prettierignore",
  ];
}

/** Splits argv into a mode and files; an unknown flag is an error. */
export function parseArgs(argv) {
  let mode = "check";
  const files = [];
  for (const a of argv) {
    if (a === "--write") mode = "write";
    else if (a === "--check") mode = "check";
    else if (a.startsWith("--")) throw new Error(`unknown option ${a}`);
    else files.push(a);
  }
  return { mode, files };
}

function installedVersion(root, name) {
  try {
    return JSON.parse(
      readFileSync(join(root, "node_modules", name, "package.json"), "utf8"),
    ).version;
  } catch {
    return undefined;
  }
}

export function run(root, argv) {
  let parsed;
  try {
    parsed = parseArgs(argv);
  } catch (e) {
    console.error(`format: ${e.message}`);
    return 2;
  }
  // lint-staged passes absolute paths; the gui test reads paths relative to the repository root.
  const files = parsed.files.map((f) =>
    isAbsolute(f) ? relative(root, f) : f,
  );
  const found = problems({
    locked: lockedVersions(
      readFileSync(join(root, "package-lock.json"), "utf8"),
    ),
    installed: Object.fromEntries(
      PACKAGES.map((n) => [n, installedVersion(root, n)]),
    ),
    guiModules: existsSync(join(root, "gui", "node_modules")),
    files,
  });
  if (found.length > 0) {
    for (const p of found) console.error(`format: ${p}`);
    return 1;
  }
  const bin = join(root, "node_modules", "prettier", "bin", "prettier.cjs");
  const r = spawnSync(
    process.execPath,
    [bin, ...prettierArgs(parsed.mode, parsed.files)],
    { cwd: root, stdio: "inherit" },
  );
  return r.status ?? 1;
}

if (
  process.argv[1] &&
  pathToFileURL(process.argv[1]).href === import.meta.url
) {
  const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
  process.exit(run(root, process.argv.slice(2)));
}
