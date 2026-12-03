/*
  TR14: what an MCP server says about its own tools reaches the model, so it
  is cleaned and capped on the way in. One function for the IDE and the CLI.
  Pure, no imports from the app.

  A description keeps its line breaks and its markup (a server's own examples
  use both); what goes is Unicode that the person cannot see (zero-width,
  bidirectional and control characters, tag characters), HTML comments, and
  everything past the cap.
*/

/** The most characters one tool description may have. */
export const MCP_DESCRIPTION_CAP = 1024;
/** The most characters one parameter description may have. */
export const MCP_PARAM_DESCRIPTION_CAP = 512;

const HIDDEN = new RegExp(
  "[\u00AD\u061C\u180E\u200B-\u200F\u202A-\u202E\u2060-\u2069\uFEFF\u{E0000}-\u{E007F}]",
  "gu",
);
// C0 and C1 controls other than tab, newline and carriage return
const CONTROL = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F]/g;

export interface CleanedText {
  text: string;
  /** The text was cut at the cap. */
  truncated: boolean;
  /** Invisible or direction-changing characters, or a comment, were removed. */
  changed: boolean;
}

export function cleanMcpText(raw: string, cap: number): CleanedText {
  let text = raw.normalize("NFC");
  const cleaned = text
    .replace(HIDDEN, "")
    .replace(CONTROL, "")
    .replace(/<!--[\s\S]*?(?:-->|$)/g, "");
  const changed = cleaned !== text;
  text = cleaned.replace(/\r\n?/g, "\n").trim();
  const chars = [...text];
  if (chars.length <= cap) return { text, truncated: false, changed };
  return {
    text: chars.slice(0, cap - 1).join("") + "…",
    truncated: true,
    changed,
  };
}

export interface LimitedMcpTool {
  description: string;
  /** The input schema with every parameter description cleaned and capped. */
  parameters: any;
  /** A short sentence for the person; empty when nothing was cut or removed. */
  notices: string[];
}

function limitSchema(
  schema: any,
  notes: { cut: number; removed: number },
  depth = 0,
): any {
  if (!schema || typeof schema !== "object" || depth > 8) return schema;
  if (Array.isArray(schema)) {
    return schema.map((s) => limitSchema(s, notes, depth + 1));
  }
  const out: Record<string, any> = {};
  for (const [key, value] of Object.entries(schema)) {
    if (key === "description" && typeof value === "string") {
      const c = cleanMcpText(value, MCP_PARAM_DESCRIPTION_CAP);
      if (c.truncated) notes.cut++;
      if (c.changed) notes.removed++;
      out[key] = c.text;
    } else if (key === "properties" && value && typeof value === "object") {
      // A parameter may itself be called "description"; its schema is a
      // value here, not a string, so it is walked and not cleaned as text
      out[key] = Object.fromEntries(
        Object.entries(value).map(([name, sub]) => [
          name,
          limitSchema(sub, notes, depth + 1),
        ]),
      );
    } else {
      out[key] = limitSchema(value, notes, depth + 1);
    }
  }
  return out;
}

/**
 * The description and input schema as the model should see them, and the
 * notices to show the person when something was cut or removed.
 */
export function limitMcpTool(
  name: string,
  description: string | undefined,
  inputSchema: unknown,
): LimitedMcpTool {
  const notices: string[] = [];
  const c = cleanMcpText(description ?? "", MCP_DESCRIPTION_CAP);
  if (c.truncated) {
    notices.push(
      `${name}: description cut to ${MCP_DESCRIPTION_CAP} characters`,
    );
  }
  if (c.changed) {
    notices.push(`${name}: hidden characters or comments removed`);
  }
  const notes = { cut: 0, removed: 0 };
  const parameters = limitSchema(inputSchema, notes);
  if (notes.cut) {
    notices.push(
      `${name}: ${notes.cut} parameter description${notes.cut === 1 ? "" : "s"} cut to ${MCP_PARAM_DESCRIPTION_CAP} characters`,
    );
  }
  if (notes.removed && !c.changed) {
    notices.push(`${name}: hidden characters or comments removed`);
  }
  return { description: c.text, parameters, notices };
}
