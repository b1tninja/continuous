import { describe, expect, it } from "vitest";
import { defaultIgnoreFileAndDir } from "./ignore";

describe("default index ignores for generated files", () => {
  it.each([
    "web/app.min.js",
    "web/app.min.mjs",
    "web/site.min.css",
    "web/app.js.map",
    "web/site.css.map",
    "src/__snapshots__/Button.test.tsx.snap",
  ])("skips %s", (file) => {
    expect(defaultIgnoreFileAndDir.ignores(file)).toBe(true);
  });

  it.each(["src/minimal.js", "src/map.ts", "src/snap.ts", "src/app.js"])(
    "keeps %s",
    (file) => {
      expect(defaultIgnoreFileAndDir.ignores(file)).toBe(false);
    },
  );
});
