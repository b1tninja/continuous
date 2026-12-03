import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import {
  anchorsOf,
  checkDocs,
  compare,
  internalTarget,
  slugify,
} from "./docs-health.mjs";

const here = dirname(fileURLToPath(import.meta.url));

function site(pages, config = {}) {
  const root = mkdtempSync(join(tmpdir(), "docs-health-"));
  const nav = { tabs: [{ tab: "T", pages: Object.keys(pages) }] };
  writeFileSync(
    join(root, "docs.json"),
    JSON.stringify({ navigation: nav, ...config }),
  );
  for (const [name, text] of Object.entries(pages)) {
    mkdirSync(dirname(join(root, `${name}.mdx`)), { recursive: true });
    writeFileSync(join(root, `${name}.mdx`), text);
  }
  return root;
}

test("a clean site has no findings", () => {
  const root = site({
    a: "# A\n\nSee [b](/b#second-part) and [self](#a).\n",
    "dir/b": "# B\n\n## Second part\n\n[a](../a)\n",
  });
  // "b" is at dir/b here, so link to it by its real path.
  writeFileSync(
    join(root, "a.mdx"),
    "# A\n\nSee [b](/dir/b#second-part) and [self](#a).\n",
  );
  assert.deepEqual(checkDocs(root), []);
});

test("a planted dead anchor is reported", () => {
  const root = site({
    a: "# A\n\n[b](/b#nope)\n",
    b: "# B\n\n## Real\n",
  });
  assert.deepEqual(checkDocs(root), ["dead-anchor a.mdx:3 /b#nope"]);
});

test("a planted raw autolink is reported, but not in code", () => {
  const root = site({
    a: "# A\n\nGo to <https://example.com/x>.\n\n`<https://ok.example>`\n\n```\n<https://ok.example>\n```\n",
  });
  assert.deepEqual(checkDocs(root), [
    "autolink a.mdx:3 <https://example.com/x>",
  ]);
});

test("a link to a missing page, a missing nav page and an orphan are reported", () => {
  const root = site({ a: "# A\n\n[x](/missing)\n" });
  writeFileSync(join(root, "lonely.mdx"), "# Lonely\n");
  const docs = JSON.parse(readFileSync(join(root, "docs.json"), "utf8"));
  docs.navigation.tabs[0].pages.push("gone");
  writeFileSync(join(root, "docs.json"), JSON.stringify(docs));
  assert.deepEqual(checkDocs(root).sort(), [
    "dead-link a.mdx:3 /missing",
    "nav-missing gone",
    "orphan lonely",
  ]);
});

test("a redirect that shadows a page and a redirect to nowhere are reported", () => {
  const root = site(
    { a: "# A\n", b: "# B\n" },
    {
      redirects: [
        { source: "/a", destination: "/b" },
        { source: "/old", destination: "/nowhere" },
        { source: "/older", destination: "https://github.com/x/y" },
        { source: "/ok", destination: "/b" },
      ],
    },
  );
  assert.deepEqual(checkDocs(root).sort(), [
    "redirect-dead /old -> /nowhere",
    "redirect-shadowed /a -> /b",
  ]);
});

test("a link to a redirect source resolves", () => {
  const root = site(
    { a: "# A\n\n[old](/old)\n", b: "# B\n" },
    { redirects: [{ source: "/old", destination: "/b" }] },
  );
  assert.deepEqual(checkDocs(root), []);
});

test("anchors: headings with code, explicit ids and html ids", () => {
  const set = anchorsOf(
    '## `--policy`\n### Run limits (2)\n## Named {#custom}\n<a id="raw"></a>\n```\n# not a heading\n```\n',
  );
  for (const a of ["--policy", "run-limits-2", "custom", "raw"]) {
    assert.ok(set.has(a), a);
  }
  assert.ok(!set.has("not-a-heading"));
  assert.equal(slugify("Plan edits & Questions"), "plan-edits--questions");
});

test("internalTarget leaves external links alone and resolves relative ones", () => {
  assert.equal(internalTarget("https://x.dev/a", "p"), null);
  assert.equal(internalTarget("mailto:a@b.c", "p"), null);
  assert.deepEqual(internalTarget("../c.mdx#h", "a/b"), {
    page: "c",
    anchor: "h",
  });
  assert.deepEqual(internalTarget("/docs/x/y", "p"), {
    page: "x/y",
    anchor: "",
  });
});

test("compare separates new findings from baseline entries that no longer apply", () => {
  assert.deepEqual(compare(["a", "b"], ["b", "c"]), {
    fresh: ["a"],
    stale: ["c"],
  });
});

test("today's docs tree has no finding outside the baseline", () => {
  const baseline = JSON.parse(
    readFileSync(join(here, "docs-health.baseline.json"), "utf8"),
  ).allowed;
  const { fresh } = compare(
    checkDocs(join(here, "..", "..", "docs")),
    baseline,
  );
  assert.deepEqual(fresh, []);
});
