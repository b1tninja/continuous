import { sanitizeFetchedText } from "../fetchedText";
import { secretKindsInUrl } from "../fetchUrlSafety";

/**
 * The outbound links of a fetched page, as a short list after its text
 * (ROADMAP WB9). The model can only follow a link it is shown, and a fetch
 * from a list is still a fetch: the address passes the same checks and asks
 * the same questions as any other. The list is part of the page, so the
 * names and addresses in it are the page's words, and the item that carries
 * it is marked untrusted like the page itself.
 */

/** At most this many links are listed. */
export const MAX_PAGE_LINKS = 20;
/** A longer address is left out: it is a payload more than a place. */
export const MAX_LINK_URL_CHARS = 300;
const MAX_LINK_TEXT_CHARS = 80;

export const LINKS_ITEM_NAME = "Links on this page";

export interface PageLink {
  url: string;
  text: string;
}

/** The anchor elements of a parsed page: only what this module reads. */
interface AnchorSource {
  querySelectorAll(selector: string): ArrayLike<{
    getAttribute(name: string): string | null;
    textContent: string | null;
  }>;
}

/**
 * Absolute http and https links, in page order, each address once. Dropped:
 * same-page anchors (the page itself with a fragment), a fragment on any other
 * address (the page is the same), addresses with credentials, a secret-shaped
 * value or more than 300 characters, and every other scheme. `total` counts
 * the links that qualify, so the result can say how many were left out.
 */
export function extractPageLinks(
  document: AnchorSource,
  pageUrl: URL,
): { links: PageLink[]; total: number } {
  const page = new URL(pageUrl);
  page.hash = "";
  const seen = new Set<string>();
  const links: PageLink[] = [];
  let total = 0;
  for (const anchor of Array.from(document.querySelectorAll("a[href]"))) {
    const raw = anchor.getAttribute("href")?.trim();
    if (!raw) continue;
    let target: URL;
    try {
      target = new URL(raw, pageUrl);
    } catch {
      continue;
    }
    if (target.protocol !== "http:" && target.protocol !== "https:") continue;
    if (target.username || target.password) continue;
    target.hash = "";
    const href = target.href;
    if (href === page.href || seen.has(href)) continue;
    if (href.length > MAX_LINK_URL_CHARS) continue;
    if (secretKindsInUrl(target).length > 0) continue;
    seen.add(href);
    total++;
    if (links.length < MAX_PAGE_LINKS) {
      links.push({ url: href, text: linkText(anchor.textContent) });
    }
  }
  return { links, total };
}

function linkText(text: string | null): string {
  const flat = sanitizeFetchedText(text ?? "")
    .replace(/\s+/g, " ")
    .trim();
  return flat.length > MAX_LINK_TEXT_CHARS
    ? `${flat.slice(0, MAX_LINK_TEXT_CHARS - 1)}…`
    : flat;
}

/** The list as text: one link a line, the address last, and how many were left out. */
export function formatPageLinks(links: PageLink[], total: number): string {
  const head =
    total > links.length
      ? `${links.length} of ${total} links on the page (the names and addresses are the page's own words):`
      : `${links.length} ${links.length === 1 ? "link" : "links"} on the page (the names and addresses are the page's own words):`;
  return [
    head,
    ...links.map((l) => (l.text ? `- ${l.text} <${l.url}>` : `- <${l.url}>`)),
  ].join("\n");
}
