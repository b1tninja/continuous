import { COPY_STYLES, copyableHref, escapeHtml } from "./copyFlavors";

/**
 * The HTML for a selection in a rendered message. The page's own markup has
 * theme colours, class names, buttons and KaTeX's two renderings; a browser
 * copies all of it, so a paste into a light document shows white text. This
 * rewrites the selected nodes through the same allow-list and inline styles
 * as `markdownToCopyHtml`: known tags are kept with a fixed style, wrappers
 * (div, span) are unwrapped to their text, and controls and scripts are
 * dropped with their contents.
 */

const KEEP: Record<string, string> = {
  H1: "h1",
  H2: "h2",
  H3: "h3",
  H4: "h4",
  H5: "h5",
  H6: "h6",
  P: "p",
  BLOCKQUOTE: "blockquote",
  PRE: "pre",
  CODE: "code",
  UL: "ul",
  OL: "ol",
  LI: "li",
  TABLE: "table",
  THEAD: "thead",
  TBODY: "tbody",
  TR: "tr",
  TH: "th",
  TD: "td",
  HR: "hr",
  BR: "br",
  A: "a",
  STRONG: "strong",
  B: "strong",
  EM: "em",
  I: "em",
  DEL: "del",
  S: "del",
};

const DROP = new Set([
  "SCRIPT",
  "STYLE",
  "BUTTON",
  "INPUT",
  "SELECT",
  "TEXTAREA",
  "SVG",
  "IMG",
  "IFRAME",
  "OBJECT",
  "EMBED",
  "TEMPLATE",
  "NOSCRIPT",
  "CANVAS",
  "VIDEO",
  "AUDIO",
  "MATH",
]);

const TEX = 'annotation[encoding="application/x-tex"]';

function texOf(formula: Element): string {
  const tex = (formula.querySelector(TEX)?.textContent ?? "").trim();
  const display =
    formula.parentElement?.classList.contains("katex-display") ?? false;
  return display ? `$$\n${tex}\n$$` : `$${tex}$`;
}

function serialize(node: Node, inPre: boolean): string {
  if (node.nodeType === Node.TEXT_NODE) {
    return escapeHtml(node.textContent ?? "");
  }
  if (node.nodeType !== Node.ELEMENT_NODE && node.nodeType !== 11) return "";
  const element = node as Element;
  if (node.nodeType === Node.ELEMENT_NODE) {
    if (element.classList.contains("katex")) {
      return escapeHtml(texOf(element));
    }
    if (DROP.has(element.tagName.toUpperCase())) return "";
    if (element.getAttribute("aria-hidden") === "true") return "";
  }
  const tag =
    node.nodeType === Node.ELEMENT_NODE
      ? KEEP[element.tagName.toUpperCase()]
      : undefined;
  const childPre = inPre || tag === "pre";
  const inner = Array.from(node.childNodes)
    .map((child) => serialize(child, childPre))
    .join("");
  if (!tag) return inner;
  if (tag === "br") return "<br>";
  if (tag === "hr") return `<hr style="${COPY_STYLES.hr}">`;
  if (tag === "a") {
    const href = copyableHref(element.getAttribute("href"));
    return href
      ? `<a href="${escapeHtml(href)}" style="${COPY_STYLES.a}">${inner}</a>`
      : inner;
  }
  // Highlighted code is a tree of spans: inside <pre> only the text is kept
  if (tag === "code" && inPre) {
    return `<code style="${COPY_STYLES.preCode}">${inner}</code>`;
  }
  const style = COPY_STYLES[tag];
  return style
    ? `<${tag} style="${style}">${inner}</${tag}>`
    : `<${tag}>${inner}</${tag}>`;
}

let lastSelectionCopy: { plain: string; html?: string; at: number } | null =
  null;

/** What the chat's copy handler wrote, for a host that rewrites it (Layout). */
export function rememberSelectionCopy(flavors: {
  plain: string;
  html?: string;
}) {
  lastSelectionCopy = { ...flavors, at: Date.now() };
}

/** The copy remembered in the last `withinMs`, once. */
export function takeSelectionCopy(
  withinMs = 1000,
): { plain: string; html?: string } | null {
  const last = lastSelectionCopy;
  lastSelectionCopy = null;
  if (!last || Date.now() - last.at > withinMs) return null;
  return { plain: last.plain, html: last.html };
}

/** The selected nodes of `range` as allow-listed, inline-styled HTML. */
export function rangeToCopyHtml(range: Range): string {
  return serialize(range.cloneContents(), false);
}

/**
 * True when the selection sits inside one code block: the browser's own copy
 * is exactly the code then, and is left alone.
 */
export function selectionIsInsideCode(range: Range): boolean {
  const start =
    range.commonAncestorContainer instanceof Element
      ? range.commonAncestorContainer
      : range.commonAncestorContainer.parentElement;
  return !!start?.closest("pre, code");
}
