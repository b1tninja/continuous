#!/usr/bin/env node
// Lockfile sync. Plain Node, no install.
// Each package here has its own package-lock.json, and npm does not rewrite a lockfile when only
// package.json changes. Two kinds of drift follow, and `npm ci` does not always fail on them:
//   (a) the lockfile's root `name` / `version` differ from package.json (a release bump that
//       touched package.json only);
//   (b) the lockfile holds an embedded entry for the local core package (a "../core" or
//       "../../core" link target) whose `dependencies` ranges differ from core/package.json.
// One line per finding, exit 1 if there is any.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

const FIXED_DIRS = [
  "core",
  "gui",
  "extensions/cli",
  "extensions/vscode",
  "binary",
];

const readJson = (file) => JSON.parse(readFileSync(file, "utf8"));

/** Directories (relative, forward slashes) that have both a package.json and a package-lock.json. */
export function packageDirs(root) {
  const dirs = [...FIXED_DIRS];
  const packagesDir = join(root, "packages");
  if (existsSync(packagesDir)) {
    for (const e of readdirSync(packagesDir, { withFileTypes: true })) {
      if (e.isDirectory()) dirs.push(`packages/${e.name}`);
    }
  }
  // A directory with a package.json and no lockfile stays in the list: checkDir reports it.
  return dirs.filter((d) => existsSync(join(root, d, "package.json")));
}

/** Findings for one package directory against core's package.json. */
export function checkDir(root, dir, corePkg) {
  const findings = [];
  const pkg = readJson(join(root, dir, "package.json"));
  const lockFile = `${dir}/package-lock.json`;
  if (!existsSync(join(root, lockFile))) return [`${lockFile}: missing`];
  const lock = readJson(join(root, lockFile));
  const rootEntry = lock.packages?.[""] ?? {};

  for (const field of ["name", "version"]) {
    // npm writes the root name/version both at the top and in packages[""]
    for (const [where, value] of [
      [`${lockFile} ${field}`, lock[field]],
      [`${lockFile} packages[""].${field}`, rootEntry[field]],
    ]) {
      // A missing version is reported; a missing name is still not
      if (
        value !== pkg[field] &&
        (value !== undefined || field === "version")
      ) {
        findings.push(
          `${where}: lockfile has ${JSON.stringify(value ?? null)}, ${dir}/package.json has ${JSON.stringify(pkg[field])}`,
        );
      }
    }
  }

  if (corePkg && dir !== "core") {
    const want = corePkg.dependencies ?? {};
    for (const [key, entry] of Object.entries(lock.packages ?? {})) {
      if (!/^(\.\.\/)+core$/.test(key)) continue;
      const have = entry.dependencies ?? {};
      for (const name of [
        ...new Set([...Object.keys(want), ...Object.keys(have)]),
      ].sort()) {
        if (want[name] === have[name]) continue;
        findings.push(
          `${lockFile} packages["${key}"].dependencies.${name}: lockfile has ${JSON.stringify(have[name] ?? null)}, core/package.json has ${JSON.stringify(want[name] ?? null)}`,
        );
      }
    }
  }
  return findings;
}

export function run(root = process.cwd()) {
  const dirs = packageDirs(root);
  const corePkgFile = join(root, "core", "package.json");
  const corePkg = existsSync(corePkgFile) ? readJson(corePkgFile) : undefined;
  return {
    dirs,
    findings: dirs.flatMap((d) => checkDir(root, d, corePkg)),
  };
}

if (process.argv[1]?.endsWith("check-lockfile-sync.mjs")) {
  const { dirs, findings } = run();
  if (findings.length) {
    for (const f of findings) console.log(f);
    console.error(`check-lockfile-sync: ${findings.length} finding(s)`);
    process.exit(1);
  }
  console.log(`check-lockfile-sync: ok (${dirs.length} packages)`);
}
