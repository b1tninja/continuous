import assert from "node:assert/strict";
import { readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import test from "node:test";
import {
  KEY_NAMES,
  canCreateSymlink,
  checkGuiModules,
  checkKeys,
  checkNode,
  checkPrettier,
  checkSymlink,
  checkTempPath,
  hasShortName,
  keysPresent,
} from "./doctor-dev.mjs";

test("node: same version ok, same major warns, another major fails", () => {
  assert.equal(checkNode("v22.23.4\n", "v22.23.4").status, "ok");
  assert.equal(checkNode("v22.23.4", "v22.1.0").status, "warn");
  assert.equal(checkNode("v22.23.4", "v20.0.0").status, "fail");
});

test("an 8.3 short name is found in any segment", () => {
  assert.equal(hasShortName("C:\\Users\\RUNNER~1\\AppData\\Local\\Temp"), true);
  assert.equal(hasShortName("C:\\Users\\runner\\AppData\\Local\\Temp"), false);
  assert.equal(hasShortName("/tmp/a~b/c"), false);
  assert.equal(
    checkTempPath("C:\\Users\\RUNNER~1\\Temp", "win32").status,
    "warn",
  );
  assert.equal(
    checkTempPath("C:\\Users\\RUNNER~1\\Temp", "linux").status,
    "ok",
  );
});

test("provider keys are reported by name and never by value", () => {
  const env = { ANTHROPIC_API_KEY: "sk-secret-value", OPENAI_API_KEY: "" };
  assert.deepEqual(keysPresent(env), ["ANTHROPIC_API_KEY"]);
  const r = checkKeys(env);
  assert.match(r.detail, /set: ANTHROPIC_API_KEY;/);
  assert.ok(!r.detail.includes("sk-secret-value"));
  assert.match(checkKeys({}).detail, /set: none/);
  assert.ok(KEY_NAMES.length > 0);
});

test("prettier must match the lockfile", () => {
  const locked = { prettier: "3.10.1", "prettier-plugin-tailwindcss": "0.8.1" };
  assert.equal(checkPrettier(locked, locked).status, "ok");
  const bad = checkPrettier(locked, { ...locked, prettier: "3.11.0" });
  assert.equal(bad.status, "fail");
  assert.match(bad.detail, /installed 3\.11\.0, locked 3\.10\.1/);
  assert.equal(
    checkPrettier(locked, {
      prettier: undefined,
      "prettier-plugin-tailwindcss": "0.8.1",
    }).status,
    "fail",
  );
});

test("gui modules and the symlink privilege", () => {
  assert.equal(checkGuiModules(true).status, "ok");
  assert.equal(checkGuiModules(false).status, "fail");
  assert.equal(checkSymlink(true, "win32").status, "ok");
  assert.equal(checkSymlink(false, "win32").status, "warn");
  assert.equal(checkSymlink(false, "linux").status, "fail");
});

test("the symlink probe leaves no directory behind", () => {
  const before = readdirSync(tmpdir()).filter((n) => n.startsWith("doctor-"));
  canCreateSymlink();
  const after = readdirSync(tmpdir()).filter((n) => n.startsWith("doctor-"));
  assert.equal(after.length, before.length);
});
