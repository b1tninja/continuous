#!/usr/bin/env node
// Docs health check (roadmap DOC6). Plain Node, no install. Reads docs/docs.json and docs/**/*.mdx and reports:
//   nav-missing     a page named in the navigation has no file
//   orphan          a page file is in no navigation entry
//   dead-link       an internal link points at no page
//   dead-anchor     an internal link names a heading the page does not have
//   autolink        a raw <https://...> autolink (the site renders it as a tag, not a link)
//   redirect-shadow a redirect source that is also a real page (one of the two never applies)
//   redirect-dead   an internal redirect destination that is no page
//   redirect-loop   a redirect whose destination is its own source
//   stale-claim     a page or README that says the extension is not on the Marketplace (DOC1)
// Orphans and shadowed redirects that exist today are listed in docs-health.baseline.json beside this
// file so the check can fail on a new one; remove an entry when the page is listed or deleted (DOC12).
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, "..", "..");
const BASELINE = join(HERE, "docs-health.baseline.json");

export function collectNavPages(node, out = []) {
  if (typeof node === "string") out.push(node.replace(/^\//, ""));
  else if (Array.isArray(node)) for (const n of node) collectNavPages(n, out);
  else if (node && typeof node === "object")
    for (const key of [
      "tabs",
      "groups",
      "pages",
      "anchors",
      "dropdowns",
      "menu",
    ])
      if (key in node) collectNavPages(node[key], out);
  return out;
}

export function slugify(heading) {
  return heading
    .replace(/<[^>]*>/g, "")
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/[`*_]/g, "")
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s-]/gu, "")
    .replace(/\s+/g, "-");
}

function stripCode(text) {
  return text.replace(/^(```|~~~)[^\n]*\n[\s\S]*?^\1[^\n]*$/gm, (m) =>
    m.replace(/[^\n]/g, ""),
  );
}

export function headingsOf(text) {
  const slugs = new Set();
  for (const m of stripCode(text).matchAll(/^#{1,6}\s+(.+?)\s*#*\s*$/gm))
    slugs.add(slugify(m[1]));
  for (const m of text.matchAll(/\bid=["']([^"']+)["']/g)) slugs.add(m[1]);
  return slugs;
}

export function linksOf(text) {
  const body = stripCode(text).replace(/`[^`\n]*`/g, "");
  const out = [];
  for (const m of body.matchAll(/\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g))
    out.push(m[1]);
  for (const m of body.matchAll(/\bhref=["']([^"']+)["']/g)) out.push(m[1]);
  return out;
}

export function autolinksOf(text) {
  const body = stripCode(text).replace(/`[^`\n]*`/g, "");
  return [...body.matchAll(/<(https?:\/\/[^>\s]+)>/g)].map((m) => m[1]);
}

function walk(dir, out = [], pattern = /\.mdx$/) {
  for (const name of readdirSync(dir)) {
    if (name === "node_modules" || name.startsWith(".")) continue;
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p, out, pattern);
    else if (pattern.test(name)) out.push(p);
  }
  return out;
}

function resolveTarget(href, fromPage, pages) {
  const [pathPart, anchor] = href.split("#");
  let target;
  if (pathPart === "") target = fromPage;
  else if (pathPart.startsWith("/")) target = pathPart.slice(1);
  else target = join(dirname(fromPage), pathPart).replace(/\\/g, "/");
  target = target.replace(/\.mdx?$/, "").replace(/\/$/, "");
  if (target === "") target = "index";
  if (pages.has(target)) return { target, anchor, exists: true };
  const asIndex = `${target}/index`;
  return { target: asIndex, anchor, exists: pages.has(asIndex) };
}

export function check(docsDir, { baseline = [], shadows = [] } = {}) {
  const config = JSON.parse(readFileSync(join(docsDir, "docs.json"), "utf8"));
  const texts = new Map();
  for (const f of walk(docsDir)) {
    const id = relative(docsDir, f)
      .replace(/\\/g, "/")
      .replace(/\.mdx$/, "");
    texts.set(id, readFileSync(f, "utf8"));
  }
  const pages = new Set(texts.keys());
  const nav = new Set(collectNavPages(config.navigation));
  const problems = [];
  const add = (kind, where, detail) => problems.push({ kind, where, detail });

  for (const p of nav)
    if (!pages.has(p)) add("nav-missing", p, "named in docs.json, no file");
  const allowed = new Set(baseline);
  for (const p of pages)
    if (!nav.has(p) && !allowed.has(p))
      add("orphan", p, "in no navigation entry");

  const slugCache = new Map();
  for (const [page, text] of texts) {
    for (const url of autolinksOf(text)) add("autolink", page, `<${url}>`);
    for (const href of linksOf(text)) {
      if (/^([a-z][a-z0-9+.-]*:|\/\/)/i.test(href)) continue;
      if (/\.(png|jpe?g|gif|svg|webp|mp4|css|json|ya?ml)$/i.test(href))
        continue;
      if (/^\/(images|logo|snippets)\//.test(href)) continue;
      const { target, anchor, exists } = resolveTarget(href, page, pages);
      if (!exists) {
        add("dead-link", page, href);
        continue;
      }
      if (anchor) {
        if (!slugCache.has(target))
          slugCache.set(target, headingsOf(texts.get(target)));
        const slugs = slugCache.get(target);
        if (!slugs.has(anchor) && !slugs.has(anchor.toLowerCase()))
          add("dead-anchor", page, href);
      }
    }
  }

  for (const r of config.redirects ?? []) {
    const src = r.source.replace(/^\//, "");
    if (pages.has(src) && !shadows.includes(r.source))
      add("redirect-shadow", r.source, `${r.source} is also a page`);
    if (r.destination === r.source)
      add("redirect-loop", r.source, r.destination);
    else if (r.destination.startsWith("/") && !/[*:]/.test(r.destination)) {
      const dest = r.destination
        .replace(/#.*$/, "")
        .replace(/^\//, "")
        .replace(/\/$/, "");
      if (dest !== "" && !pages.has(dest) && !pages.has(`${dest}/index`))
        add("redirect-dead", r.source, r.destination);
    }
  }
  return problems;
}

const NOT_ON_MARKETPLACE =
  /\b(?:not|isn't|is not|never)\s+(?:yet\s+)?(?:published|available|listed|on|in)\b[^.\n]{0,40}\bmarketplace\b|\bmarketplace\b[^.\n]{0,40}\b(?:not yet|coming soon|is not available)\b/i;

export function staleClaimsOf(text) {
  return stripCode(text)
    .split("\n")
    .filter((line) => NOT_ON_MARKETPLACE.test(line))
    .map((line) => line.trim());
}

function claimFiles(root) {
  const files = [join(root, "README.md")];
  for (const dir of ["vscode", "cli"])
    files.push(join(root, "extensions", dir, "README.md"));
  for (const f of walk(join(root, "docs"), [], /\.mdx?$/)) files.push(f);
  return files.filter((f) => existsSync(f));
}

export function scanStaleClaims(root) {
  const problems = [];
  for (const f of claimFiles(root))
    for (const line of staleClaimsOf(readFileSync(f, "utf8")))
      problems.push({
        kind: "stale-claim",
        where: relative(root, f).replace(/\\/g, "/"),
        detail: line.slice(0, 120),
      });
  return problems;
}

export function run(root = ROOT) {
  const known = existsSync(BASELINE)
    ? JSON.parse(readFileSync(BASELINE, "utf8"))
    : {};
  const problems = scanStaleClaims(root);
  problems.push(
    ...check(join(root, "docs"), {
      baseline: known.orphans ?? [],
      shadows: known.shadows ?? [],
    }),
  );
  for (const p of problems) console.error(`${p.kind}: ${p.where}: ${p.detail}`);
  if (problems.length)
    console.error(`${problems.length} docs health problem(s)`);
  else console.log("docs health: ok");
  return problems.length === 0;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1])
  process.exit(run() ? 0 : 1);
