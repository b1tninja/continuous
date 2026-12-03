import { describe, expect, it } from "vitest";
import { hasPlaceholder, refuseUnanchoredShrink } from "./unanchoredShrink";

const longFile = Array.from({ length: 100 }, (_, i) => `line ${i}`).join("\n");

describe("refuseUnanchoredShrink", () => {
  it("refuses a short snippet with no placeholder over a long file", () => {
    const msg = refuseUnanchoredShrink("a.ts", longFile, "function f() {}\n");
    expect(msg).toContain("Nothing was changed");
    expect(msg).toContain("100 lines");
  });

  it("allows a snippet that uses a placeholder", () => {
    expect(
      refuseUnanchoredShrink(
        "a.ts",
        longFile,
        "// ... existing code ...\nfoo();\n// ... existing code ...",
      ),
    ).toBeUndefined();
  });

  it("allows a short file to be rewritten", () => {
    expect(refuseUnanchoredShrink("a.ts", "a\nb\nc", "x")).toBeUndefined();
  });

  it("allows a payload that is most of the file", () => {
    const rewrite = longFile.split("\n").slice(0, 80).join("\n");
    expect(refuseUnanchoredShrink("a.ts", longFile, rewrite)).toBeUndefined();
  });

  it("counts CRLF files by lines", () => {
    const crlf = longFile.replace(/\n/g, "\r\n");
    expect(refuseUnanchoredShrink("a.ts", crlf, "x")).toBeDefined();
  });

  it("recognises placeholders in several comment styles", () => {
    expect(hasPlaceholder("# ... rest of code ...")).toBe(true);
    expect(hasPlaceholder("{/* ... existing code ... */}")).toBe(true);
    expect(hasPlaceholder("const a = [...b, ...c];")).toBe(false);
  });
});
