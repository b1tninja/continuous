import { createRequire } from "node:module";
import remarkMath from "remark-math";
import { visit } from "unist-util-visit";
import { describe, expect, it } from "vitest";
import { convertParenMath, protectProseDollars } from "./mathSource";
import { normalizeDisplayMathBlocks } from "./normalizeDisplayMathBlocks";

const require = createRequire(import.meta.url);
const unified = require("react-remark/node_modules/unified");
const remarkParse = require("react-remark/node_modules/remark-parse");

/** The inline formulas the chat parser finds, with `$…$` on or off. */
function inlineFormulas(markdown: string, inlineMath: boolean): string[] {
  const patched = convertParenMath(normalizeDisplayMathBlocks(markdown));
  const source = inlineMath ? protectProseDollars(patched) : patched;
  const tree = unified()
    .use(remarkParse)
    .use(remarkMath, { singleDollarTextMath: inlineMath })
    .parse(source);
  const found: string[] = [];
  visit(tree, "inlineMath", (node: { value: string }) => {
    found.push(node.value);
  });
  return found;
}

/** Prose that must stay prose with `$…$` on. */
const PROSE = [
  "The ticket costs $5 and the hotel $120 a night.",
  "Run echo $HOME and then echo $PATH in the shell.",
  "A lone dollar sign: $",
  "Pay $5 today, or $10 tomorrow.",
  "Set $FOO=1 before building, then unset $FOO.",
];

describe("ui.inlineMath", () => {
  it("leaves each line of the prose fixture as prose when on", () => {
    for (const line of PROSE) {
      expect(inlineFormulas(line, true), line).toEqual([]);
    }
  });

  it("reads $…$ as maths when on", () => {
    expect(inlineFormulas("Then $x^2$ is positive.", true)).toEqual(["x^2"]);
  });

  it("reads no $…$ as maths when off", () => {
    expect(inlineFormulas("Then $x^2$ is positive.", false)).toEqual([]);
    expect(inlineFormulas("$a$ and $b$", false)).toEqual([]);
  });

  it("still reads \\(…\\) as maths when off, and when on", () => {
    expect(inlineFormulas("Then \\(x^2\\) is positive.", false)).toEqual([
      "x^2",
    ]);
    expect(inlineFormulas("Then \\(x^2\\) is positive.", true)).toEqual([
      "x^2",
    ]);
  });

  it("leaves \\(…\\) alone in code", () => {
    expect(convertParenMath("use `\\(a\\)` here")).toBe("use `\\(a\\)` here");
    const fenced = "```\nre = /\\(a\\)/\n```";
    expect(convertParenMath(fenced)).toBe(fenced);
  });
});
