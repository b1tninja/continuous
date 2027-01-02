/**
 * The fenced code blocks of a reply, for `/copy code`. Fences of backticks
 * or tildes count at any indentation, since a block inside a list item is
 * indented with it; that indentation is taken off the block's lines.
 */

export interface CodeBlock {
  /** The first word after the opening fence, when it looks like a language. */
  language?: string;
  content: string;
}

const OPEN = /^([ \t]*)(`{3,}|~{3,})(.*)$/;
const CLOSE = /^[ \t]*(`{3,}|~{3,})[ \t]*$/;
const LANGUAGE = /^[\w+#.-]{1,20}$/;

function opening(line: string) {
  const m = OPEN.exec(line);
  if (!m) return undefined;
  const [, indent, fence, info] = m;
  // ```inline``` on one line is not a fence
  if (fence[0] === "`" && info.includes("`")) return undefined;
  const word = info.trim().split(/\s+/)[0] ?? "";
  return {
    indent: indent.length,
    fence,
    language: LANGUAGE.test(word) ? word : undefined,
  };
}

function closes(line: string, fence: string): boolean {
  const m = CLOSE.exec(line);
  return !!m && m[1][0] === fence[0] && m[1].length >= fence.length;
}

function dedent(line: string, indent: number): string {
  let i = 0;
  while (i < indent && (line[i] === " " || line[i] === "\t")) i++;
  return line.slice(i);
}

/** Blocks with content, in order. One left open runs to the end. */
export function codeBlocks(markdown: string): CodeBlock[] {
  const blocks: CodeBlock[] = [];
  let open: ReturnType<typeof opening>;
  let lines: string[] = [];
  const finish = () => {
    const content = lines.join("\n").trimEnd();
    if (open && content) {
      blocks.push({
        ...(open.language && { language: open.language }),
        content,
      });
    }
    open = undefined;
    lines = [];
  };
  for (const line of markdown.split("\n")) {
    if (!open) open = opening(line);
    else if (closes(line, open.fence)) finish();
    else lines.push(dedent(line, open.indent));
  }
  finish();
  return blocks;
}
