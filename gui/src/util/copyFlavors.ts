import remarkParse from "remark-parse";
import { unified } from "unified";
import { remarkTables } from "../components/StyledMarkdownPreview/utils/remarkTables";

/**
 * One copy, three ways. `markdown` is the source as written; `plain` is the
 * readable text with the Markdown marks removed and code kept as written;
 * `html` is a rendering that word processors, mail and chat apps accept.
 *
 * The HTML is built here from the Markdown tree by an allow-list: only the
 * tags below are written, and the only attributes are `style` (fixed strings
 * from this file), `href` (http, https or mailto only) and a numeric `start`
 * on an ordered list.
 * Raw HTML in the source is dropped, as the chat view drops it, and every text
 * value is escaped. Nothing depends on a class name or a style sheet.
 */
export interface CopyFlavors {
  plain: string;
  markdown: string;
  html: string;
}

type Node = {
  type: string;
  value?: string;
  children?: Node[];
  depth?: number;
  ordered?: boolean;
  start?: number | null;
  spread?: boolean;
  checked?: boolean | null;
  url?: string;
  alt?: string | null;
  lang?: string | null;
  identifier?: string;
  label?: string;
  align?: (string | null)[];
  tagName?: string;
};

const MONO = "Consolas,'Courier New',monospace";
const BORDER = "1px solid #d0d7de";

/** Inline styles by tag. Fixed strings, never built from the message. */
export const COPY_STYLES: Record<string, string> = {
  h1: "font-size:1.6em;font-weight:600;margin:0.6em 0 0.4em",
  h2: "font-size:1.35em;font-weight:600;margin:0.6em 0 0.4em",
  h3: "font-size:1.15em;font-weight:600;margin:0.6em 0 0.4em",
  h4: "font-size:1em;font-weight:600;margin:0.6em 0 0.4em",
  h5: "font-size:0.95em;font-weight:600;margin:0.6em 0 0.4em",
  h6: "font-size:0.9em;font-weight:600;margin:0.6em 0 0.4em",
  p: "margin:0 0 0.75em",
  blockquote: `margin:0 0 0.75em;padding:0 0 0 0.75em;border-left:3px solid #d0d7de;color:#57606a`,
  pre: `margin:0 0 0.75em;padding:8px 12px;background:#f6f8fa;border:${BORDER};border-radius:4px;white-space:pre-wrap;font-family:${MONO};font-size:0.9em`,
  code: `padding:0.1em 0.3em;background:#f6f8fa;border-radius:3px;font-family:${MONO};font-size:0.9em`,
  preCode: `font-family:${MONO}`,
  ul: "margin:0 0 0.75em;padding-left:1.5em",
  ol: "margin:0 0 0.75em;padding-left:1.5em",
  li: "margin:0.2em 0",
  taskLi: "margin:0.2em 0;list-style-type:none",
  table: "border-collapse:collapse;margin:0 0 0.75em",
  th: `border:${BORDER};padding:4px 8px;font-weight:600;background:#f6f8fa`,
  td: `border:${BORDER};padding:4px 8px`,
  hr: `border:none;border-top:${BORDER};margin:1em 0`,
  a: "color:#0969da;text-decoration:underline",
  strong: "font-weight:600",
  em: "font-style:italic",
  del: "text-decoration:line-through",
};

const HTML_SCHEMES = new Set(["http:", "https:", "mailto:"]);

export function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/** An absolute http, https or mailto URL, or undefined. */
export function copyableHref(
  url: string | undefined | null,
): string | undefined {
  if (typeof url !== "string") return undefined;
  const trimmed = url.trim();
  try {
    const parsed = new URL(trimmed);
    return HTML_SCHEMES.has(parsed.protocol) ? trimmed : undefined;
  } catch {
    return undefined;
  }
}

function open(tag: string, styleKey: string = tag): string {
  const style = COPY_STYLES[styleKey];
  return style ? `<${tag} style="${style}">` : `<${tag}>`;
}

function normalizeNewlines(text: string): string {
  return text.replace(/\r\n/g, "\n").replace(/\r/g, "\n");
}

const BLOCK_TYPES = new Set([
  "paragraph",
  "heading",
  "thematicBreak",
  "blockquote",
  "list",
  "listItem",
  "code",
  "html",
  "definition",
  "table",
  "math",
]);

const TASK = /^\[([ xX])\][ \t]+/;

/** `- [ ] x` and `- [x] x`: GFM task items, which CommonMark reads as text. */
function markTaskItems(node: Node) {
  if (node.type === "listItem" && node.checked == null) {
    const first = node.children?.[0];
    const text = first?.type === "paragraph" ? first.children?.[0] : undefined;
    if (text?.type === "text" && text.value) {
      const match = TASK.exec(text.value);
      if (match) {
        node.checked = match[1] !== " ";
        text.value = text.value.slice(match[0].length);
      }
    }
  }
  node.children?.forEach(markTaskItems);
}

/** remarkTables leaves the text around a table at block level: wrap it. */
function wrapLooseInline(node: Node) {
  if (!node.children) return;
  const container =
    node.type === "root" ||
    node.type === "blockquote" ||
    node.type === "listItem";
  if (container) {
    const out: Node[] = [];
    let run: Node[] = [];
    const flush = () => {
      if (run.some((n) => n.type !== "text" || (n.value ?? "").trim() !== "")) {
        out.push({ type: "paragraph", children: run });
      }
      run = [];
    };
    for (const child of node.children) {
      if (BLOCK_TYPES.has(child.type)) {
        flush();
        out.push(child);
      } else {
        run.push(child);
      }
    }
    flush();
    node.children = out;
  }
  node.children.forEach(wrapLooseInline);
}

function parse(markdown: string): {
  tree: Node;
  definitions: Map<string, string>;
} {
  const processor = unified()
    .use(remarkParse)
    .use(remarkTables as any);
  const tree = processor.runSync(processor.parse(markdown)) as unknown as Node;
  wrapLooseInline(tree);
  markTaskItems(tree);
  const definitions = new Map<string, string>();
  const collect = (node: Node) => {
    if (node.type === "definition" && node.identifier && node.url) {
      definitions.set(node.identifier.toLowerCase(), node.url);
    }
    node.children?.forEach(collect);
  };
  collect(tree);
  return { tree, definitions };
}

// ---------------------------------------------------------------- plain text

function inlinePlain(nodes: Node[] | undefined, defs: Map<string, string>) {
  return (nodes ?? []).map((n) => inlineNodePlain(n, defs)).join("");
}

function linkPlain(text: string, url: string | undefined): string {
  if (!url) return text;
  if (!text.trim() || text === url) return url;
  return `${text} (${url})`;
}

function inlineNodePlain(node: Node, defs: Map<string, string>): string {
  switch (node.type) {
    case "text":
    case "inlineCode":
    case "inlineMath":
      return node.value ?? "";
    case "break":
      return "\n";
    case "html":
      return /^<br\s*\/?>$/i.test((node.value ?? "").trim()) ? "\n" : "";
    case "link":
      return linkPlain(inlinePlain(node.children, defs), node.url);
    case "linkReference": {
      const url = defs.get((node.identifier ?? "").toLowerCase());
      const text = inlinePlain(node.children, defs);
      return url ? linkPlain(text, url) : text;
    }
    case "image":
      return linkPlain(node.alt ?? "", node.url);
    case "imageReference": {
      const url = defs.get((node.identifier ?? "").toLowerCase());
      return linkPlain(node.alt ?? "", url);
    }
    case "element":
      return inlinePlain(node.children, defs);
    default:
      return inlinePlain(node.children, defs);
  }
}

function indent(text: string, by: string, first: string): string {
  return text
    .split("\n")
    .map((line, i) => (i === 0 ? first + line : line ? by + line : line))
    .join("\n");
}

function blocksPlain(nodes: Node[] | undefined, defs: Map<string, string>) {
  return (nodes ?? [])
    .map((n) => blockPlain(n, defs))
    .filter((s): s is string => s !== null)
    .join("\n\n");
}

function blockPlain(node: Node, defs: Map<string, string>): string | null {
  switch (node.type) {
    case "paragraph":
    case "heading":
      return inlinePlain(node.children, defs);
    case "code":
    case "math":
      return node.value ?? "";
    case "thematicBreak":
      return "---";
    case "blockquote":
      return blocksPlain(node.children, defs);
    case "list": {
      const start = node.start ?? 1;
      const join = node.spread ? "\n\n" : "\n";
      return (node.children ?? [])
        .map((item, i) => {
          const marker = node.ordered ? `${start + i}. ` : "- ";
          const task =
            item.checked == null ? "" : item.checked ? "[x] " : "[ ] ";
          const body = (item.children ?? [])
            .map((n) => blockPlain(n, defs))
            .filter((s): s is string => s !== null)
            .join(item.spread ? "\n\n" : "\n");
          return indent(task + body, " ".repeat(marker.length), marker);
        })
        .join(join);
    }
    case "table":
      return (node.children ?? [])
        .map((row) =>
          (row.children ?? [])
            .map((cell) => inlinePlain(cell.children, defs).trim())
            .join("\t"),
        )
        .join("\n");
    case "html":
    case "definition":
      return null;
    default:
      return inlinePlain(node.children, defs) || null;
  }
}

/** Readable text: marks removed, links as `text (url)`, code as written. */
export function markdownToPlain(markdown: string): string {
  const source = normalizeNewlines(markdown);
  const { tree, definitions } = parse(source);
  const plain = blocksPlain(tree.children, definitions);
  return source.endsWith("\n") ? `${plain}\n` : plain;
}

// ---------------------------------------------------------------------- html

function inlineHtml(nodes: Node[] | undefined, defs: Map<string, string>) {
  return (nodes ?? []).map((n) => inlineNodeHtml(n, defs)).join("");
}

function linkHtml(inner: string, url: string | undefined): string {
  const href = copyableHref(url);
  if (href) {
    return `<a href="${escapeHtml(href)}" style="${COPY_STYLES.a}">${inner || escapeHtml(href)}</a>`;
  }
  // A link the chat would not open stays visible as text
  if (!url) return inner;
  return inner ? `${inner} (${escapeHtml(url)})` : escapeHtml(url);
}

function inlineNodeHtml(node: Node, defs: Map<string, string>): string {
  switch (node.type) {
    case "text":
    case "inlineMath":
      return escapeHtml(node.value ?? "");
    case "inlineCode":
      return `${open("code")}${escapeHtml(node.value ?? "")}</code>`;
    case "strong":
      return `${open("strong")}${inlineHtml(node.children, defs)}</strong>`;
    case "emphasis":
      return `${open("em")}${inlineHtml(node.children, defs)}</em>`;
    case "delete":
      return `${open("del")}${inlineHtml(node.children, defs)}</del>`;
    case "break":
      return "<br>";
    case "html":
      return /^<br\s*\/?>$/i.test((node.value ?? "").trim()) ? "<br>" : "";
    case "link":
      return linkHtml(inlineHtml(node.children, defs), node.url);
    case "linkReference": {
      const url = defs.get((node.identifier ?? "").toLowerCase());
      const inner = inlineHtml(node.children, defs);
      return url ? linkHtml(inner, url) : inner;
    }
    // An image is written as a link: a pasted remote image would be fetched
    // by the app it is pasted into, and the chat may have blocked it
    case "image":
      return linkHtml(escapeHtml(node.alt ?? ""), node.url);
    case "imageReference":
      return linkHtml(
        escapeHtml(node.alt ?? ""),
        defs.get((node.identifier ?? "").toLowerCase()),
      );
    default:
      return inlineHtml(node.children, defs);
  }
}

function blocksHtml(nodes: Node[] | undefined, defs: Map<string, string>) {
  return (nodes ?? []).map((n) => blockHtml(n, defs)).join("");
}

function alignStyle(align: string | null | undefined): string {
  return align === "left" || align === "right" || align === "center"
    ? `;text-align:${align}`
    : "";
}

function blockHtml(node: Node, defs: Map<string, string>): string {
  switch (node.type) {
    case "paragraph":
      return `${open("p")}${inlineHtml(node.children, defs)}</p>`;
    case "heading": {
      const depth = Math.min(Math.max(node.depth ?? 1, 1), 6);
      return `${open(`h${depth}`)}${inlineHtml(node.children, defs)}</h${depth}>`;
    }
    case "code":
    case "math":
      return `${open("pre")}${open("code", "preCode")}${escapeHtml(node.value ?? "")}</code></pre>`;
    case "thematicBreak":
      return `<hr style="${COPY_STYLES.hr}">`;
    case "blockquote":
      return `${open("blockquote")}${blocksHtml(node.children, defs)}</blockquote>`;
    case "list": {
      const tag = node.ordered ? "ol" : "ul";
      const start =
        node.ordered && node.start != null && node.start !== 1
          ? ` start="${Number(node.start) | 0}"`
          : "";
      const items = (node.children ?? []).map((item) => {
        const task = item.checked != null;
        const box = item.checked ? "☑ " : "☐ ";
        // A tight item's paragraphs are written without <p>, as a browser shows them
        const body = (item.children ?? [])
          .map((child, i) => {
            const inner =
              child.type === "paragraph" && !item.spread && !node.spread
                ? inlineHtml(child.children, defs)
                : blockHtml(child, defs);
            return task && i === 0 ? escapeHtml(box) + inner : inner;
          })
          .join("");
        return `${open("li", task ? "taskLi" : "li")}${body}</li>`;
      });
      return `<${tag}${start} style="${COPY_STYLES[tag]}">${items.join("")}</${tag}>`;
    }
    case "table": {
      const [head, ...body] = node.children ?? [];
      const row = (r: Node, cellTag: "th" | "td") =>
        `<tr>${(r.children ?? [])
          .map(
            (cell, i) =>
              `<${cellTag} style="${COPY_STYLES[cellTag]}${alignStyle(node.align?.[i])}">${inlineHtml(cell.children, defs)}</${cellTag}>`,
          )
          .join("")}</tr>`;
      const thead = head ? `<thead>${row(head, "th")}</thead>` : "";
      const tbody = body.length
        ? `<tbody>${body.map((r) => row(r, "td")).join("")}</tbody>`
        : "";
      return `${open("table")}${thead}${tbody}</table>`;
    }
    case "html":
    case "definition":
      return "";
    default: {
      const inner = inlineHtml(node.children, defs);
      return inner ? `${open("p")}${inner}</p>` : "";
    }
  }
}

/** HTML with inline styles only, built from an allow-list (see above). */
export function markdownToCopyHtml(markdown: string): string {
  const { tree, definitions } = parse(normalizeNewlines(markdown));
  return blocksHtml(tree.children, definitions);
}

export function markdownToCopyFlavors(markdown: string): CopyFlavors {
  const source = normalizeNewlines(markdown);
  return {
    markdown: source,
    plain: markdownToPlain(source),
    html: markdownToCopyHtml(source),
  };
}
