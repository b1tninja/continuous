import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { DEFAULT_ENV_PASSTHROUGH } from "../../context/mcp/envDefaults";

import {
  readEnvPassthrough,
  standardEnvNames,
  writeEnvPassthrough,
} from "./envPassthrough";

const CONFIG = `# my config
name: test
version: 1.0.0 # keep
schema: v1
mcpServers:
  # the only one
  - name: one
    command: npx
`;

let dir: string;
let file: string;
const text = () => fs.readFileSync(file, "utf8");

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "mcp-envpass-"));
  file = path.join(dir, "config.yaml");
  fs.writeFileSync(file, CONFIG);
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

describe("readEnvPassthrough", () => {
  it("says not set, with the built-in names and whether each is set, never a value", () => {
    const r = readEnvPassthrough(file, { HTTPS_PROXY: "http://u:s3cret@p" });
    expect(r.own).toBeNull();
    expect(r.builtIn.map((v) => v.name)).toEqual(DEFAULT_ENV_PASSTHROUGH);
    expect(r.builtIn).toContainEqual({ name: "HTTPS_PROXY", set: true });
    expect(r.builtIn).toContainEqual({ name: "TZ", set: false });
    expect(JSON.stringify(r)).not.toContain("s3cret");
    expect(r.problem).toBeUndefined();
  });

  it("tells an empty list from a list and from not set", () => {
    fs.writeFileSync(file, `${CONFIG}mcpEnvPassthrough: []\n`);
    expect(readEnvPassthrough(file, {}).own).toEqual([]);
    expect(standardEnvNames(file)).toEqual([]);

    fs.writeFileSync(file, `${CONFIG}mcpEnvPassthrough: [A, B]\n`);
    expect(readEnvPassthrough(file, { B: "" }).own).toEqual([
      { name: "A", set: false },
      { name: "B", set: true },
    ]);
  });

  it("does not repeat a value written into the list", () => {
    fs.writeFileSync(file, `${CONFIG}mcpEnvPassthrough: ["T=s3cret"]\n`);
    const r = readEnvPassthrough(file, {});
    expect(r.own).toEqual([{ name: "T=…", set: false }]);
  });

  it("reports a file that does not parse, without quoting it", () => {
    fs.writeFileSync(file, 'name: "s3cret\n');
    const r = readEnvPassthrough(file, {});
    expect(r.problem).toMatch(/does not parse/);
    expect(r.problem).not.toContain("s3cret");
    expect(standardEnvNames(file)).toEqual(DEFAULT_ENV_PASSTHROUGH);
  });

  it("reports a value that is not a list", () => {
    fs.writeFileSync(file, `${CONFIG}mcpEnvPassthrough: HOME\n`);
    expect(readEnvPassthrough(file, {}).problem).toMatch(/not a list/);
  });

  it("is not set when there is no file", () => {
    const r = readEnvPassthrough(path.join(dir, "none.yaml"), {});
    expect(r).toMatchObject({ own: null });
    expect(r.problem).toBeUndefined();
  });
});

describe("writeEnvPassthrough", () => {
  it("adds the list after the other keys, keeping comments and order", () => {
    expect(writeEnvPassthrough(file, [" A ", "B", "A", ""])).toEqual({
      ok: true,
      changed: true,
    });
    expect(text()).toBe(`${CONFIG}mcpEnvPassthrough:\n  - A\n  - B\n`);
  });

  it("writes [] to pass none, and removes the key for not set", () => {
    writeEnvPassthrough(file, []);
    expect(text()).toBe(`${CONFIG}mcpEnvPassthrough: []\n`);
    writeEnvPassthrough(file, null);
    expect(text()).toBe(CONFIG);
  });

  it("writes nothing when it is already not set", () => {
    const before = fs.statSync(file).mtimeMs;
    expect(writeEnvPassthrough(file, null)).toEqual({
      ok: true,
      changed: false,
    });
    expect(fs.statSync(file).mtimeMs).toBe(before);
    const none = path.join(dir, "none.yaml");
    expect(writeEnvPassthrough(none, null)).toMatchObject({ ok: true });
    expect(fs.existsSync(none)).toBe(false);
    expect(writeEnvPassthrough(none, ["A"])).toMatchObject({ ok: false });
  });

  it("refuses a file that does not parse and leaves it", () => {
    fs.writeFileSync(file, "name: [\n");
    for (const names of [["A"], null]) {
      const r = writeEnvPassthrough(file, names);
      expect(r).toMatchObject({ ok: false });
      expect(text()).toBe("name: [\n");
    }
  });

  it("refuses a value in place of a name, without repeating it", () => {
    const r = writeEnvPassthrough(file, ["TOKEN=s3cret"]);
    expect(r).toMatchObject({ ok: false });
    expect(JSON.stringify(r)).not.toContain("s3cret");
    expect(writeEnvPassthrough(file, undefined as never)).toMatchObject({
      ok: false,
    });
    expect(text()).toBe(CONFIG);
  });
});
