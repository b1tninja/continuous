import assert from "node:assert/strict";
import test from "node:test";
import {
  lockedVersions,
  needsGuiModules,
  parseArgs,
  prettierArgs,
  problems,
} from "./format.mjs";

const locked = { prettier: "3.10.1", "prettier-plugin-tailwindcss": "0.8.1" };

test("lockedVersions reads both packages from the lockfile", () => {
  const lock = JSON.stringify({
    packages: {
      "node_modules/prettier": { version: "3.10.1" },
      "node_modules/prettier-plugin-tailwindcss": { version: "0.8.1" },
    },
  });
  assert.deepEqual(lockedVersions(lock), locked);
  assert.equal(lockedVersions("{}").prettier, undefined);
});

test("matching versions and gui modules give no problem", () => {
  assert.deepEqual(
    problems({ locked, installed: locked, guiModules: true }),
    [],
  );
});

test("a different or missing prettier is refused", () => {
  const other = problems({
    locked,
    installed: { ...locked, prettier: "3.11.0" },
    guiModules: true,
  });
  assert.equal(other.length, 1);
  assert.match(other[0], /3\.11\.0 is installed but .* names 3\.10\.1/);
  const missing = problems({
    locked,
    installed: { ...locked, "prettier-plugin-tailwindcss": undefined },
    guiModules: true,
  });
  assert.match(missing[0], /not installed/);
});

test("a lockfile that names nothing is a problem", () => {
  const out = problems({ locked: {}, installed: locked, guiModules: true });
  assert.equal(out.length, 2);
});

test("gui/node_modules is needed only for gui files or the whole tree", () => {
  const base = { locked, installed: locked, guiModules: false };
  assert.equal(problems({ ...base, files: [] }).length, 1);
  assert.equal(problems({ ...base, files: ["gui/src/App.tsx"] }).length, 1);
  assert.equal(problems({ ...base, files: ["core/index.ts"] }).length, 0);
  assert.equal(needsGuiModules([".\\gui\\src\\a.tsx"]), true);
  assert.equal(needsGuiModules(["guide/readme.md"]), false);
  assert.equal(needsGuiModules(["**/*.ts"]), true);
});

test("arguments: mode, files, and the whole-tree default", () => {
  assert.deepEqual(parseArgs([]), { mode: "check", files: [] });
  assert.deepEqual(parseArgs(["--write", "a.ts", "b.md"]), {
    mode: "write",
    files: ["a.ts", "b.md"],
  });
  assert.throws(() => parseArgs(["--fix"]), /unknown option/);
  assert.deepEqual(prettierArgs("write", ["a.ts"]), ["--write", "a.ts"]);
  const whole = prettierArgs("check", []);
  assert.equal(whole[0], "--check");
  assert.ok(whole.includes(".prettierignore"));
});
