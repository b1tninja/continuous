import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

// core's vitest files are written for core's @types/node and use ES modules
// (import.meta.url, Server.closeAllConnections). The VS Code type check compiles
// core as commonjs against an older @types/node, so it must not compile them.
const tsconfig = readFileSync(
  new URL("../../extensions/vscode/tsconfig.json", import.meta.url),
  "utf8",
);

test("the VS Code tsconfig excludes core's *.vitest.ts files", () => {
  assert.match(tsconfig, /"\.\.\/\.\.\/core\/\*\*\/\*\.vitest\.ts"/);
});

test("the VS Code tsconfig still includes core sources", () => {
  assert.match(tsconfig, /"\.\.\/\.\.\/core\/\*\*\/\*\.ts"/);
});
