import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import {
  check,
  headingsOf,
  scanStaleClaims,
  slugify,
  staleClaimsOf,
} from "./docs-health.mjs";

function site(pages, config = {}) {
  const dir = mkdtempSync(join(tmpdir(), "docs-health-"));
  for (const [name, body] of Object.entries(pages)) {
    mkdirSync(dirname(join(dir, `${name}.mdx`)), { recursive: true });
    writeFileSync(join(dir, `${name}.mdx`), body);
  }
  const nav = {
    tabs: [{ tab: "T", groups: [{ group: "G", pages: Object.keys(pages) }] }],
  };
  writeFileSync(
    join(dir, "docs.json"),
    JSON.stringify({ navigation: nav, ...config }),
  );
  return dir;
}

const kinds = (problems) => problems.map((p) => p.kind);

test("a clean site reports nothing", () => {
  const dir = site({
    a: "# Alpha\n\nSee [b](/b#second-part) and [self](#alpha).\n",
    b: "# Beta\n\n## Second part\n",
  });
  assert.deepEqual(check(dir), []);
});

test("a planted dead anchor is reported", () => {
  const dir = site({ a: "[b](/b#nope)\n", b: "# Beta\n" });
  assert.deepEqual(kinds(check(dir)), ["dead-anchor"]);
});

test("a planted dead link is reported, relative and absolute", () => {
  const dir = site({ a: "[x](/missing) and [y](./gone)\n" });
  assert.deepEqual(kinds(check(dir)), ["dead-link", "dead-link"]);
});

test("a planted raw autolink is reported, but not inside code", () => {
  const dir = site({
    a: "See <https://example.com/x>.\n\n```md\n<https://in-code.example>\n```\n\nInline `<https://inline.example>` too.\n",
  });
  const problems = check(dir);
  assert.deepEqual(kinds(problems), ["autolink"]);
  assert.equal(problems[0].detail, "<https://example.com/x>");
});

test("external links, images and code-fenced links are not checked", () => {
  const dir = site({
    a: "[ext](https://example.com) ![i](/images/x.png)\n\n```\n[no](/nowhere)\n```\n",
  });
  assert.deepEqual(check(dir), []);
});

test("a page in no navigation entry is an orphan unless baselined", () => {
  const dir = site({ a: "# A\n" });
  writeFileSync(join(dir, "lonely.mdx"), "# Lonely\n");
  assert.deepEqual(kinds(check(dir)), ["orphan"]);
  assert.deepEqual(check(dir, { baseline: ["lonely"] }), []);
});

test("a navigation entry with no file is reported", () => {
  const dir = site({ a: "# A\n" });
  writeFileSync(
    join(dir, "docs.json"),
    JSON.stringify({
      navigation: {
        tabs: [{ tab: "T", groups: [{ group: "G", pages: ["a", "ghost"] }] }],
      },
    }),
  );
  assert.deepEqual(kinds(check(dir)), ["nav-missing"]);
});

test("redirects: shadowed source, dead destination and loop", () => {
  const dir = site(
    { a: "# A\n", b: "# B\n" },
    {
      redirects: [
        { source: "/a", destination: "/b" },
        { source: "/old", destination: "/ghost" },
        { source: "/loop", destination: "/loop" },
        { source: "/fine", destination: "/a" },
        { source: "/ext", destination: "https://example.com" },
      ],
    },
  );
  assert.deepEqual(kinds(check(dir)), [
    "redirect-shadow",
    "redirect-dead",
    "redirect-loop",
  ]);
  assert.deepEqual(kinds(check(dir, { shadows: ["/a"] })), [
    "redirect-dead",
    "redirect-loop",
  ]);
});

test("stale-claim lint flags 'not on the Marketplace' and nothing else", () => {
  assert.equal(
    staleClaimsOf("The extension is not on the Marketplace yet.").length,
    1,
  );
  assert.equal(
    staleClaimsOf("Not yet published to the VS Code Marketplace.").length,
    1,
  );
  assert.equal(
    staleClaimsOf(
      "Install from the Marketplace.\n\n```\nnot on the marketplace\n```\n",
    ).length,
    0,
  );
});

test("the repository's own pages carry no stale Marketplace claim", () => {
  const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
  assert.deepEqual(scanStaleClaims(root), []);
});

test("slugify and headingsOf follow the heading text", () => {
  assert.equal(slugify("The `cn` tool: what's new?"), "the-cn-tool-whats-new");
  const slugs = headingsOf(
    "# One\n\n```\n# not a heading\n```\n\n## Two **bold**\n",
  );
  assert.ok(
    slugs.has("one") && slugs.has("two-bold") && !slugs.has("not-a-heading"),
  );
});
