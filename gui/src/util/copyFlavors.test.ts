import { describe, expect, it } from "vitest";

import {
  COPY_STYLES,
  markdownToCopyFlavors,
  markdownToCopyHtml,
  markdownToPlain,
} from "./copyFlavors";

const ALLOWED_TAGS = new Set([
  "H1",
  "H2",
  "H3",
  "H4",
  "H5",
  "H6",
  "P",
  "BLOCKQUOTE",
  "PRE",
  "CODE",
  "UL",
  "OL",
  "LI",
  "TABLE",
  "THEAD",
  "TBODY",
  "TR",
  "TH",
  "TD",
  "HR",
  "A",
  "STRONG",
  "EM",
  "DEL",
  "BR",
]);

/** Parse the html flavor and check every element and attribute. */
function assertSafe(html: string) {
  const doc = new DOMParser().parseFromString(
    `<body>${html}</body>`,
    "text/html",
  );
  for (const element of doc.body.querySelectorAll("*")) {
    expect(ALLOWED_TAGS.has(element.tagName), element.tagName).toBe(true);
    for (const attr of element.attributes) {
      expect(["style", "href", "start"]).toContain(attr.name);
      if (attr.name === "href") {
        expect(attr.value).toMatch(/^(https?:|mailto:)/);
      }
    }
  }
  expect(html).not.toMatch(/class=/);
  return doc.body;
}

describe("markdownToCopyHtml", () => {
  it("writes headings with inline styles and no classes", () => {
    const html = markdownToCopyHtml("# Title\n\n## Sub\n\nText");
    expect(html).toBe(
      `<h1 style="${COPY_STYLES.h1}">Title</h1><h2 style="${COPY_STYLES.h2}">Sub</h2><p style="${COPY_STYLES.p}">Text</p>`,
    );
    assertSafe(html);
  });

  it("nests lists and keeps ordered starts", () => {
    const body = assertSafe(
      markdownToCopyHtml("3. three\n4. four\n   - inner a\n   - inner b\n"),
    );
    const ol = body.querySelector("ol")!;
    expect(ol.getAttribute("start")).toBe("3");
    expect(ol.children).toHaveLength(2);
    const inner = ol.querySelector("li ul")!;
    expect([...inner.children].map((li) => li.textContent)).toEqual([
      "inner a",
      "inner b",
    ]);
  });

  it("writes a table with header cells and alignment", () => {
    const body = assertSafe(
      markdownToCopyHtml(
        "Before\n\n| Fruit | Count |\n|:------|------:|\n| Apple | 3 |\n| Pear | 10 |\n",
      ),
    );
    const ths = [...body.querySelectorAll("thead th")];
    expect(ths.map((th) => th.textContent)).toEqual(["Fruit", "Count"]);
    const cells = [...body.querySelectorAll("tbody td")].map(
      (td) => td.textContent,
    );
    expect(cells).toEqual(["Apple", "3", "Pear", "10"]);
    expect(
      body.querySelector("tbody td:nth-child(2)")!.getAttribute("style"),
    ).toContain("text-align:right");
    expect(body.querySelector("p")!.textContent).toBe("Before");
  });

  it("keeps safe links and turns unsafe ones into text", () => {
    const body = assertSafe(
      markdownToCopyHtml(
        "[docs](https://example.com/a?b=1&c=2) and [run](command:evil) and [rel](./a.md)",
      ),
    );
    const links = body.querySelectorAll("a");
    expect(links).toHaveLength(1);
    expect(links[0].getAttribute("href")).toBe("https://example.com/a?b=1&c=2");
    expect(body.textContent).toContain("run (command:evil)");
    expect(body.textContent).toContain("rel (./a.md)");
  });

  it("resolves reference links", () => {
    const body = assertSafe(
      markdownToCopyHtml("See [the guide][g].\n\n[g]: https://example.com/g\n"),
    );
    expect(body.querySelector("a")!.getAttribute("href")).toBe(
      "https://example.com/g",
    );
  });

  it("writes inline code and fenced code verbatim, without the language as a class", () => {
    const source =
      "Run `npm test`.\n\n```ts\nconst a = 1 < 2 && b > 3;\n  indented();\n```\n";
    const html = markdownToCopyHtml(source);
    const body = assertSafe(html);
    expect(body.querySelector("p code")!.textContent).toBe("npm test");
    expect(body.querySelector("pre code")!.textContent).toBe(
      "const a = 1 < 2 && b > 3;\n  indented();",
    );
    expect(html).not.toContain("language-");
    expect(html).not.toContain("hljs");
  });

  it("writes blockquotes, emphasis and rules", () => {
    const body = assertSafe(
      markdownToCopyHtml("> **bold** and *em* and ~~gone~~\n\n---\n"),
    );
    expect(body.querySelector("blockquote strong")!.textContent).toBe("bold");
    expect(body.querySelector("blockquote em")!.textContent).toBe("em");
    expect(body.querySelector("hr")).not.toBeNull();
  });

  it("writes task items as boxes", () => {
    const body = assertSafe(markdownToCopyHtml("- [ ] todo\n- [x] done\n"));
    expect(
      [...body.querySelectorAll("li")].map((li) => li.textContent),
    ).toEqual(["\u2610 todo", "\u2611 done"]);
  });

  it("escapes text", () => {
    const html = markdownToCopyHtml("5 < 6 & \"quotes\" 'single'");
    expect(html).toContain(
      "5 &lt; 6 &amp; &quot;quotes&quot; &#39;single&#39;",
    );
  });

  it("never lets script, event handlers or javascript: links through", () => {
    const hostile = [
      "<script>alert(1)</script>",
      "",
      'Hello <img src=x onerror="alert(1)"> there',
      "",
      '<div onclick="steal()">click</div>',
      "",
      "[x](javascript:alert(1))",
      "",
      "![pic](https://evil.example/track.png)",
      "",
      "`<script>alert(2)</script>` and inline <svg onload=alert(3)>",
      "",
      "```html",
      "<script>alert(4)</script>",
      "```",
    ].join("\n");
    const html = markdownToCopyHtml(hostile);
    const body = assertSafe(html);
    expect(html).not.toMatch(/<script/i);
    expect(html).not.toMatch(/<img/i);
    expect(html).not.toMatch(/<svg/i);
    expect(html).not.toMatch(/\son\w+=/i);
    expect(html).not.toContain('href="javascript');
    // The code samples stay visible, as text
    expect(body.querySelector("pre code")!.textContent).toBe(
      "<script>alert(4)</script>",
    );
    expect(body.querySelector("p code")!.textContent).toBe(
      "<script>alert(2)</script>",
    );
    // The image is a link, so pasting it fetches nothing
    expect(
      body.querySelector('a[href="https://evil.example/track.png"]'),
    ).not.toBeNull();
  });
});

describe("markdownToPlain", () => {
  it("removes marks and keeps code as written", () => {
    expect(
      markdownToPlain(
        "# Title\n\nSome **bold** and `code` and [a link](https://x.test).\n\n```py\nif a:\n    b()\n```\n",
      ),
    ).toBe(
      "Title\n\nSome bold and code and a link (https://x.test).\n\nif a:\n    b()\n",
    );
  });

  it("indents nested lists and keeps task boxes", () => {
    expect(
      markdownToPlain("1. one\n2. two\n   - a\n   - [x] b\n\n- [ ] later\n"),
    ).toBe("1. one\n2. two\n   - a\n   - [x] b\n\n- [ ] later\n");
  });

  it("writes table rows with tabs", () => {
    expect(markdownToPlain("| A | B |\n|---|---|\n| 1 | 2 |")).toBe(
      "A\tB\n1\t2",
    );
  });

  it("drops raw html and keeps quoted text", () => {
    expect(markdownToPlain("> quoted\n\n<script>x</script>\n\nafter")).toBe(
      "quoted\n\nafter",
    );
  });
});

describe("markdownToCopyFlavors", () => {
  it("returns the source unchanged except for newlines", () => {
    const flavors = markdownToCopyFlavors("# A\r\n\r\nb");
    expect(flavors.markdown).toBe("# A\n\nb");
    expect(flavors.plain).toBe("A\n\nb");
    expect(flavors.html).toContain("<h1");
  });
});
