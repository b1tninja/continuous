#!/usr/bin/env node
// Docs health check (Track DOC, DOC6), standard library only, offline.
//
// Reads docs/docs.json and every docs/**/*.mdx and reports:
//  - nav-missing       a page named in the navigation has no file
//  - orphan            a page file that no navigation entry lists
//  - dead-link         an internal link whose page does not exist
//  - dead-anchor       an internal link whose #anchor is not a heading of the page
//  - autolink          a raw <https://...> in prose (MDX reads it as a tag and the page fails to build)
//  - redirect-shadowed a redirect whose source is a real page, so it can never fire
//  - redirect-dead     a redirect to an internal page that does not exist
//
// Findings already on the tree are listed in scripts/ci/docs-health.baseline.json, one string per finding;
// the check fails on a finding that is not in the list. Fixing a page does not fail the check: it prints the
// entries that no longer apply, so the list shrinks.
//
// Usage: node scripts/ci/docs-health.mjs [--root docs] [--baseline file] [--update-baseline]
import {
  existsSync,
  readdirSync,
  readFileSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

function walk(dir, out = []) {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p, out);
    else if (name.endsWith(".mdx")) out.push(p);
  }
  return out;
}

export function navPages(nav) {
  const pages = [];
  (function visit(node) {
    if (typeof node === "string") pages.push(node);
    else if (Array.isArray(node)) node.forEach(visit);
    else if (node && typeof node === "object") {
      for (const key of ["tabs", "groups", "pages", "anchors", "dropdowns"]) {
        if (node[key]) visit(node[key]);
      }
    }
  })(nav);
  return pages;
}

// Blank out fenced and inline code so examples are not read as links or tags. Line numbers are kept.
export function stripCode(text, inline = true) {
  let fence = null;
  return text
    .split(/\r?\n/)
    .map((line) => {
      const m = /^\s*(`{3,}|~{3,})/.exec(line);
      if (fence) {
        if (m && m[1][0] === fence[0] && m[1].length >= fence.length) {
          fence = null;
        }
        return "";
      }
      if (m) {
        fence = m[1];
        return "";
      }
      return inline
        ? line.replace(/`[^`\n]*`/g, (s) => " ".repeat(s.length))
        : line;
    })
    .join("\n");
}

export function slugify(heading) {
  return heading
    .replace(/\{#[^}]*\}\s*$/, "")
    .replace(/<[^>]*>/g, "")
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/[`*_~]/g, "")
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s-]/gu, "")
    .replace(/\s/g, "-");
}

export function anchorsOf(text) {
  const anchors = new Set();
  for (const line of stripCode(text, false).split("\n")) {
    const h = /^#{1,6}\s+(.*?)\s*#*\s*$/.exec(line);
    if (h) {
      anchors.add(slugify(h[1]));
      const explicit = /\{#([^}\s]+)\}\s*$/.exec(h[1]);
      if (explicit) anchors.add(explicit[1]);
    }
  }
  for (const m of text.matchAll(/\bid=["']([^"']+)["']/g)) anchors.add(m[1]);
  return anchors;
}

function pageKey(file, root) {
  return relative(root, file)
    .replace(/\\/g, "/")
    .replace(/\.mdx$/, "");
}

// Where a link points: { page, anchor } for an internal link, null for anything else.
export function internalTarget(href, fromPage) {
  let h = href.trim();
  if (!h || /^[a-z][a-z0-9+.-]*:/i.test(h) || h.startsWith("//")) return null;
  let anchor = "";
  const hash = h.indexOf("#");
  if (hash >= 0) {
    anchor = h.slice(hash + 1);
    h = h.slice(0, hash);
  }
  h = h.replace(/\?.*$/, "");
  if (h === "") return { page: fromPage, anchor };
  if (h.startsWith("/docs/")) h = h.slice(5);
  if (h.startsWith("/")) {
    return { page: h.replace(/^\/+|\/+$/g, "").replace(/\.mdx?$/, ""), anchor };
  }
  if (/\.(png|jpe?g|gif|svg|webp|mp4|pdf|json|yaml|yml|txt|zip)$/i.test(h)) {
    return null;
  }
  const parts = fromPage.split("/").slice(0, -1);
  for (const seg of h.split("/")) {
    if (seg === "..") parts.pop();
    else if (seg !== "." && seg !== "") parts.push(seg);
  }
  return { page: parts.join("/").replace(/\.mdx?$/, ""), anchor };
}

export function checkDocs(root) {
  const findings = [];
  const add = (kind, where, detail) =>
    findings.push(`${kind} ${where}${detail ? ` ${detail}` : ""}`);

  const config = JSON.parse(readFileSync(join(root, "docs.json"), "utf8"));
  const texts = new Map();
  const anchors = new Map();
  for (const f of walk(root)) {
    const key = pageKey(f, root);
    const text = readFileSync(f, "utf8");
    texts.set(key, text);
    anchors.set(key, anchorsOf(text));
  }
  const exists = (page) =>
    texts.has(page) || texts.has(`${page}/index`) || page === "";
  const anchorsFor = (page) =>
    anchors.get(page) ?? anchors.get(`${page}/index`) ?? anchors.get("index");

  const nav = navPages(config.navigation).map((p) => p.replace(/^\/+/, ""));
  const listed = new Set(nav);
  for (const p of nav) {
    if (!exists(p)) add("nav-missing", p);
  }
  for (const p of texts.keys()) {
    if (!listed.has(p) && !listed.has(p.replace(/\/index$/, ""))) {
      add("orphan", p);
    }
  }

  const redirectSources = new Set();
  for (const r of config.redirects ?? []) {
    const bare = String(r.source).replace(/#.*$/, "").replace(/^\/+/, "");
    redirectSources.add(bare);
    if (!String(r.source).includes("#") && bare !== "" && exists(bare)) {
      add("redirect-shadowed", r.source, `-> ${r.destination}`);
    }
    const dest = internalTarget(String(r.destination), "");
    if (dest && dest.page && !exists(dest.page)) {
      add("redirect-dead", r.source, `-> ${r.destination}`);
    }
  }

  const resolves = (page) => exists(page) || redirectSources.has(page);
  for (const [page, text] of texts) {
    stripCode(text)
      .split("\n")
      .forEach((line, i) => {
        const where = `${page}.mdx:${i + 1}`;
        const auto = /<https?:\/\/[^\s>]+>/.exec(line);
        if (auto) add("autolink", where, auto[0]);
        const hrefs = [
          ...[...line.matchAll(/\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g)].map(
            (m) => m[1],
          ),
          ...[...line.matchAll(/\bhref=["']([^"']+)["']/g)].map((m) => m[1]),
        ];
        for (const href of hrefs) {
          const t = internalTarget(href, page);
          if (!t) continue;
          if (!resolves(t.page)) {
            add("dead-link", where, href);
            continue;
          }
          const known = t.anchor && exists(t.page) ? anchorsFor(t.page) : null;
          if (
            known &&
            !known.has(t.anchor) &&
            !known.has(t.anchor.toLowerCase())
          ) {
            add("dead-anchor", where, href);
          }
        }
      });
  }
  return findings;
}

export function compare(findings, baseline) {
  const allowed = new Set(baseline);
  const current = new Set(findings);
  return {
    fresh: findings.filter((f) => !allowed.has(f)),
    stale: baseline.filter((b) => !current.has(b)),
  };
}

function arg(name, fallback) {
  const i = process.argv.indexOf(name);
  return i >= 0 ? process.argv[i + 1] : fallback;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const here = dirname(fileURLToPath(import.meta.url));
  const root = resolve(arg("--root", join(here, "..", "..", "docs")));
  const baselinePath = resolve(
    arg("--baseline", join(here, "docs-health.baseline.json")),
  );
  const findings = checkDocs(root);
  if (process.argv.includes("--update-baseline")) {
    writeFileSync(
      baselinePath,
      `${JSON.stringify({ allowed: [...findings].sort() }, null, 2)}\n`,
    );
    console.log(`wrote ${findings.length} entries to ${baselinePath}`);
    process.exit(0);
  }
  const baseline = existsSync(baselinePath)
    ? JSON.parse(readFileSync(baselinePath, "utf8")).allowed
    : [];
  const { fresh, stale } = compare(findings, baseline);
  for (const s of stale) {
    console.log(`no longer applies, remove from the baseline: ${s}`);
  }
  if (fresh.length) {
    console.error(`docs health: ${fresh.length} new finding(s)`);
    for (const f of fresh) console.error(`  ${f}`);
    process.exit(1);
  }
  console.log(
    `docs health: ok (${findings.length} known finding(s) in the baseline)`,
  );
}
