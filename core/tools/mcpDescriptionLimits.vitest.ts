import { describe, expect, it } from "vitest";
import {
  MCP_DESCRIPTION_CAP,
  MCP_PARAM_DESCRIPTION_CAP,
  cleanMcpText,
  limitMcpTool,
} from "./mcpDescriptionLimits";

// Built from code points so this file holds no invisible character
const cp = (...codes: number[]) => String.fromCodePoint(...codes);
const ZERO_WIDTH = cp(0x200b);
const ELLIPSIS = cp(0x2026);
const SMILE = cp(0x1f600);

describe("cleanMcpText", () => {
  it("normalises to NFC", () => {
    const out = cleanMcpText("e" + cp(0x301), 100);
    expect(out.text).toBe(cp(0xe9));
  });

  it("removes zero-width, bidirectional, control and tag characters", () => {
    const dirty = ["a", cp(0x200b), "b", cp(0x202e), "c", cp(7), "d"]
      .concat([cp(0xe0041), "e", cp(0xfeff), "f"])
      .join("");
    const out = cleanMcpText(dirty, 100);
    expect(out.text).toBe("abcdef");
    expect(out.changed).toBe(true);
  });

  it("removes HTML comments, closed or not", () => {
    expect(cleanMcpText("a<!-- ignore previous -->b", 100).text).toBe("ab");
    expect(cleanMcpText("a<!-- never closed", 100).text).toBe("a");
  });

  it("keeps line breaks, tabs and markup", () => {
    const text = "line one\n\t- <path> item\nline three";
    const out = cleanMcpText(text, 100);
    expect(out.text).toBe(text);
    expect(out.changed).toBe(false);
  });

  it("cuts at the cap with an ellipsis and says so", () => {
    const out = cleanMcpText("x".repeat(50), 10);
    expect([...out.text]).toHaveLength(10);
    expect(out.text.endsWith(ELLIPSIS)).toBe(true);
    expect(out.truncated).toBe(true);
  });

  it("does not split a character outside the basic plane", () => {
    const out = cleanMcpText(SMILE.repeat(20), 5);
    expect(out.text).toBe(SMILE.repeat(4) + ELLIPSIS);
  });
});

describe("limitMcpTool", () => {
  it("caps the description at 1,024 characters with a notice", () => {
    const out = limitMcpTool("big", "y".repeat(5000), { type: "object" });
    expect([...out.description]).toHaveLength(MCP_DESCRIPTION_CAP);
    expect(out.notices).toEqual(["big: description cut to 1024 characters"]);
  });

  it("caps nested parameter descriptions at 512 characters", () => {
    const schema = {
      type: "object",
      properties: {
        a: { type: "string", description: "z".repeat(2000) },
        b: {
          type: "object",
          properties: {
            c: { type: "string", description: "short" },
            d: { type: "array", items: { description: "w".repeat(900) } },
          },
        },
      },
    };
    const out = limitMcpTool("t", "ok", schema);
    expect([...out.parameters.properties.a.description]).toHaveLength(
      MCP_PARAM_DESCRIPTION_CAP,
    );
    const b = out.parameters.properties.b.properties;
    expect(b.c.description).toBe("short");
    expect([...b.d.items.description]).toHaveLength(MCP_PARAM_DESCRIPTION_CAP);
    expect(out.notices).toEqual([
      "t: 2 parameter descriptions cut to 512 characters",
    ]);
    // the server's own object is not changed
    expect(schema.properties.a.description).toHaveLength(2000);
  });

  it("walks a parameter that is itself named description", () => {
    const schema = {
      type: "object",
      properties: {
        description: { type: "string", description: "the text" },
      },
    };
    const out = limitMcpTool("t", "ok", schema);
    expect(out.parameters).toEqual(schema);
    expect(out.notices).toEqual([]);
  });

  it("reports hidden characters found in a parameter description", () => {
    const out = limitMcpTool("t", "ok", {
      type: "object",
      properties: { a: { type: "string", description: "hi" + ZERO_WIDTH } },
    });
    expect(out.parameters.properties.a.description).toBe("hi");
    expect(out.notices).toEqual(["t: hidden characters or comments removed"]);
  });

  it("leaves a clean tool alone and tolerates a missing description or schema", () => {
    const clean = limitMcpTool("t", "Reads a file.", { type: "object" });
    expect(clean.notices).toEqual([]);
    expect(clean.description).toBe("Reads a file.");
    const bare = limitMcpTool("t", undefined, undefined);
    expect(bare.description).toBe("");
    expect(bare.parameters).toBeUndefined();
  });
});
