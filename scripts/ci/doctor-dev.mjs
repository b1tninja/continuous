#!/usr/bin/env node
// Read-only check of a development machine (plans/research/test-quality-strategy.md, QA25).
// Plain Node, no install. It changes nothing: the symlink probe is made in a fresh temporary
// directory that is removed again, and provider keys are reported by NAME only, never by value.
// Prints one line per check, "ok", "warn" or "fail", and exits 1 when any check fails.
//   node scripts/ci/doctor-dev.mjs
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { lockedVersions } from "./format.mjs";

/** Provider keys the key-gated suites read. Only whether each is set is reported. */
export const KEY_NAMES = [
  "ANTHROPIC_API_KEY",
  "OPENAI_API_KEY",
  "GEMINI_API_KEY",
  "MISTRAL_API_KEY",
  "AZURE_OPENAI_API_KEY",
  "CONTINUE_API_KEY",
  "VOYAGE_API_KEY",
];

const result = (name, status, detail) => ({ name, status, detail });

/** Node against .nvmrc: the major must match; a different minor or patch is a warning. */
export function checkNode(nvmrc, running) {
  const want = nvmrc.trim().replace(/^v/, "");
  const have = running.replace(/^v/, "");
  if (want === have) return result("node", "ok", `v${have}`);
  if (want.split(".")[0] === have.split(".")[0])
    return result("node", "warn", `v${have} runs, .nvmrc names v${want}`);
  return result("node", "fail", `v${have} runs, .nvmrc names v${want}`);
}

/** True when some segment of a Windows path is an 8.3 short name such as RUNNER~1. */
export function hasShortName(p) {
  return p
    .split(/[\\/]/)
    .some((seg) => /^[^~.\s]{1,6}~\d+(\.[^.\s]{1,3})?$/.test(seg));
}

export function checkTempPath(tmp, platform) {
  if (platform !== "win32") return result("temp path", "ok", "not Windows");
  return hasShortName(tmp)
    ? result(
        "temp path",
        "warn",
        `${tmp} has an 8.3 short name; tests that compare paths may differ from the product`,
      )
    : result("temp path", "ok", tmp);
}

/** Names of the keys that are set to something other than an empty string. */
export function keysPresent(env, names = KEY_NAMES) {
  return names.filter((n) => (env[n] ?? "") !== "");
}

export function checkKeys(env) {
  const set = keysPresent(env);
  const missing = KEY_NAMES.filter((n) => !set.includes(n));
  return result(
    "provider keys",
    "ok",
    `set: ${set.join(", ") || "none"}; unset: ${missing.join(", ") || "none"}; the key-gated suites skip without their key`,
  );
}

/** The installed prettier and Tailwind plugin against the lockfile. */
export function checkPrettier(locked, installed) {
  const bad = Object.keys(locked).filter(
    (n) => !installed[n] || installed[n] !== locked[n],
  );
  if (bad.length === 0)
    return result(
      "prettier",
      "ok",
      Object.entries(installed)
        .map(([n, v]) => `${n} ${v}`)
        .join(", "),
    );
  return result(
    "prettier",
    "fail",
    bad
      .map(
        (n) => `${n} installed ${installed[n] ?? "none"}, locked ${locked[n]}`,
      )
      .join("; "),
  );
}

export function checkGuiModules(exists) {
  return exists
    ? result("gui/node_modules", "ok", "present")
    : result(
        "gui/node_modules",
        "fail",
        "missing; gui formatting and gui tests need it (`cd gui && npm ci --ignore-scripts`)",
      );
}

export function checkSymlink(canSymlink, platform) {
  if (canSymlink)
    return result("symlink privilege", "ok", "can create symlinks");
  return result(
    "symlink privilege",
    platform === "win32" ? "warn" : "fail",
    "cannot create a symlink; tests that need one fail here (Developer Mode or an elevated shell)",
  );
}

/** Probes symlink creation in a fresh temporary directory and removes it again. */
export function canCreateSymlink() {
  let dir;
  try {
    dir = mkdtempSync(join(tmpdir(), "doctor-"));
    symlinkSync(dir, join(dir, "link"), "dir");
    return true;
  } catch {
    return false;
  } finally {
    if (dir) rmSync(dir, { recursive: true, force: true });
  }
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

export function runChecks(root, env = process.env) {
  const locked = lockedVersions(
    readFileSync(join(root, "package-lock.json"), "utf8"),
  );
  return [
    checkNode(readFileSync(join(root, ".nvmrc"), "utf8"), process.version),
    checkSymlink(canCreateSymlink(), process.platform),
    checkTempPath(tmpdir(), process.platform),
    checkKeys(env),
    checkPrettier(
      locked,
      Object.fromEntries(
        Object.keys(locked).map((n) => [n, installedVersion(root, n)]),
      ),
    ),
    checkGuiModules(existsSync(join(root, "gui", "node_modules"))),
  ];
}

if (
  process.argv[1] &&
  pathToFileURL(process.argv[1]).href === import.meta.url
) {
  const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
  const results = runChecks(root);
  for (const r of results)
    console.log(`${r.status.padEnd(4)} ${r.name}: ${r.detail}`);
  process.exit(results.some((r) => r.status === "fail") ? 1 : 0);
}
