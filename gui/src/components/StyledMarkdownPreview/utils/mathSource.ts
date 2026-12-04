/**
 * Source patches for inline maths (`ui.inlineMath`). Both leave fenced code and
 * inline code as they are: a dollar or `\(` is ordinary text there.
 */
const FENCE = /^ {0,3}(`{3,}|~{3,})/;
const CODE_SPAN = /(`+)[^`]*?\1(?!`)/g;
const PAREN_MATH = /\\\(([^\n]+?)\\\)/g;

/** Apply `fn` to every stretch of one line that is not inline code. */
function mapProseOfLine(line: string, fn: (prose: string) => string): string {
  const parts: string[] = [];
  let last = 0;
  for (const span of line.matchAll(CODE_SPAN)) {
    parts.push(fn(line.slice(last, span.index)), span[0]);
    last = span.index + span[0].length;
  }
  parts.push(fn(line.slice(last)));
  return parts.join("");
}

/** Apply `fn` to the prose of every line outside a fenced code block. */
function mapProse(text: string, fn: (prose: string) => string): string {
  let fence: string | null = null;
  return text
    .split("\n")
    .map((line) => {
      const marker = FENCE.exec(line)?.[1];
      if (fence) {
        if (marker && marker[0] === fence[0] && marker.length >= fence.length) {
          fence = null;
        }
        return line;
      }
      if (marker) {
        fence = marker;
        return line;
      }
      return mapProseOfLine(line, fn);
    })
    .join("\n");
}

/**
 * `\(x^2\)` is inline maths too, and the form that cannot be mistaken for
 * prose, so it works whether or not `$…$` is on. Markdown reads `\(` as an
 * escaped bracket, so it is rewritten to `$$x^2$$` (inline maths with doubled
 * dollars) before the text is parsed.
 */
export function convertParenMath(text: string): string {
  if (!text.includes("\\(")) return text;
  return mapProse(text, (prose) =>
    prose.replace(PAREN_MATH, (match, body: string) =>
      body.trim() ? `$$${body.trim()}$$` : match,
    ),
  );
}

/** A single `$`: not escaped and not part of `$$`. */
function isSingleDollar(text: string, at: number): boolean {
  return (
    text[at] === "$" &&
    text[at - 1] !== "$" &&
    text[at - 1] !== "\\" &&
    text[at + 1] !== "$"
  );
}

function nextSingleDollar(text: string, from: number): number {
  for (let i = from; i < text.length; i++) {
    if (isSingleDollar(text, i)) return i;
  }
  return -1;
}

/**
 * With `$…$` on, a pair is maths only when it looks like maths: no space after
 * the opening dollar, none before the closing one, and no digit straight after
 * it. "costs $5 and the hotel $120" and "echo $HOME then $PATH" are prose, so
 * every other single dollar gets a backslash and is read as a plain dollar.
 */
function protectDollarsInProse(prose: string): string {
  let out = "";
  let i = 0;
  while (i < prose.length) {
    if (!isSingleDollar(prose, i)) {
      out += prose[i++];
      continue;
    }
    const close = nextSingleDollar(prose, i + 1);
    const opensWell = i + 1 < prose.length && !/\s/.test(prose[i + 1]);
    const closesWell =
      close > i + 1 &&
      !/\s/.test(prose[close - 1]) &&
      !/\d/.test(prose[close + 1] ?? "");
    if (opensWell && closesWell) {
      out += prose.slice(i, close + 1);
      i = close + 1;
    } else {
      out += "\\$";
      i++;
    }
  }
  return out;
}

export function protectProseDollars(text: string): string {
  if (!text.includes("$")) return text;
  return mapProse(text, protectDollarsInProse);
}
