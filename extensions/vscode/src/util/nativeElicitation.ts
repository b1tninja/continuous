import {
  coerceAnswer,
  looksLikeSecretField,
  type ElicitField,
} from "core/context/mcp/mcpElicitationForm";
import type { NativeElicitRequest } from "core/context/mcp/mcpElicitationNative";

/**
 * An MCP server's question, asked with VS Code's own controls: a modal
 * dialog, quick picks and input boxes opened by the extension host. The
 * panel's content cannot draw into them or click them. The dialog names the
 * server by the name in the person's configuration; the server's own words
 * are shown as its words, in the detail.
 *
 * The VS Code calls are passed in (`NativeElicitUi`), so this logic is tested
 * without VS Code and works wherever the extension host does, a web or
 * remote one included.
 */

export interface PickItem {
  label: string;
  description?: string;
  /** What the item stands for */
  id: string;
  picked?: boolean;
}

export interface NativeElicitUi {
  /** A modal dialog: the button pressed, or undefined when it was closed */
  modal(
    message: string,
    detail: string,
    buttons: string[],
  ): Promise<string | undefined>;
  pickOne(
    title: string,
    placeHolder: string | undefined,
    items: PickItem[],
    isCancelled: () => boolean,
  ): Promise<PickItem | undefined>;
  pickMany(
    title: string,
    placeHolder: string | undefined,
    items: PickItem[],
    isCancelled: () => boolean,
  ): Promise<PickItem[] | undefined>;
  input(options: {
    title: string;
    prompt: string | undefined;
    value: string | undefined;
    password: boolean;
    validate: (text: string) => string | undefined;
    isCancelled: () => boolean;
  }): Promise<string | undefined>;
  /** The address to hand the browser (a forwarded one for a remote window) */
  resolveExternal(url: string): Promise<string>;
  openExternal(url: string): Promise<boolean>;
}

export type NativeElicitAnswer =
  | { action: "accept"; content?: Record<string, unknown> }
  | { action: "decline" | "cancel" };

const ANSWER = "Answer";
const DECLINE = "Decline";
const OPEN = "Open in browser";
const SKIP = "(skip)";

const CANCEL: NativeElicitAnswer = { action: "cancel" };
const DECLINED: NativeElicitAnswer = { action: "decline" };

function cleanLine(text: string, max: number): string {
  return text.replace(/\s+/g, " ").trim().slice(0, max);
}

function serverWords(message: string): string {
  const text = message.trim();
  return text ? `The server says:\n\n${text.slice(0, 1500)}` : "";
}

/** The step title: ours, with the configured server name. */
function stepTitle(
  server: string,
  index: number,
  total: number,
  f: ElicitField,
) {
  return `${cleanLine(server, 60)} (${index + 1}/${total}): ${cleanLine(f.title, 80)}`;
}

function describe(f: ElicitField): string | undefined {
  const parts = [
    f.description ? cleanLine(f.description, 200) : "",
    f.required ? "" : "optional",
  ].filter(Boolean);
  return parts.length ? parts.join(" - ") : undefined;
}

function textOf(value: unknown): string | undefined {
  if (value === undefined || value === null) return undefined;
  return Array.isArray(value) ? value.join(", ") : String(value);
}

/** One field, asked. `undefined` means the person closed the prompt. */
async function askField(
  ui: NativeElicitUi,
  server: string,
  field: ElicitField,
  index: number,
  total: number,
  isCancelled: () => boolean,
): Promise<{ value: unknown } | undefined> {
  const title = stepTitle(server, index, total, field);
  const placeHolder = describe(field);
  const skip: PickItem[] = field.required
    ? []
    : [{ label: SKIP, id: "\u0000skip" }];

  if (field.kind === "boolean") {
    const def =
      field.default === true ? "yes" : field.default === false ? "no" : "";
    const items: PickItem[] = [
      {
        label: "Yes",
        id: "yes",
        description: def === "yes" ? "default" : undefined,
      },
      {
        label: "No",
        id: "no",
        description: def === "no" ? "default" : undefined,
      },
      ...skip,
    ];
    const picked = await ui.pickOne(title, placeHolder, items, isCancelled);
    if (!picked) return undefined;
    return {
      value: picked.id === "\u0000skip" ? undefined : picked.id === "yes",
    };
  }

  if (field.kind === "enum") {
    const items: PickItem[] = [
      ...(field.options ?? []).map((o) => ({
        label: o.label,
        id: o.value,
        description: o.value === field.default ? "default" : undefined,
      })),
      ...skip,
    ];
    const picked = await ui.pickOne(title, placeHolder, items, isCancelled);
    if (!picked) return undefined;
    return { value: picked.id === "\u0000skip" ? undefined : picked.id };
  }

  if (field.kind === "multienum") {
    const defaults = Array.isArray(field.default) ? field.default : [];
    const items: PickItem[] = (field.options ?? []).map((o) => ({
      label: o.label,
      id: o.value,
      picked: defaults.includes(o.value),
    }));
    for (;;) {
      const picked = await ui.pickMany(title, placeHolder, items, isCancelled);
      if (!picked) return undefined;
      if (picked.length === 0 && field.required) continue;
      return { value: picked.map((p) => p.id) };
    }
  }

  const text = await ui.input({
    title,
    prompt: placeHolder,
    value: textOf(field.default),
    password: looksLikeSecretField(field),
    validate: (t) => {
      const r = coerceAnswer(field, t);
      return r.ok ? undefined : r.error;
    },
    isCancelled,
  });
  if (text === undefined) return undefined;
  const result = coerceAnswer(field, text);
  return result.ok ? { value: result.value } : undefined;
}

async function askForm(
  ui: NativeElicitUi,
  request: Extract<NativeElicitRequest, { kind: "form" }>,
  isCancelled: () => boolean,
): Promise<NativeElicitAnswer> {
  const server = cleanLine(request.server, 60);
  if (request.complete === false) {
    // The form cannot be shown in full: nothing is guessed, only Decline
    await ui.modal(
      `${server} asked a question this editor cannot show`,
      `${serverWords(request.message)}\n\nIt will be declined.`,
      [DECLINE],
    );
    return DECLINED;
  }
  const n = request.fields.length;
  const gate = await ui.modal(
    `Answer a question from the MCP server "${server}"?`,
    `${serverWords(request.message)}\n\nIt asks for ${n} ${n === 1 ? "answer" : "answers"}. Answer only if you expect this from "${server}".`,
    [ANSWER, DECLINE],
  );
  if (gate === DECLINE) return DECLINED;
  if (gate !== ANSWER) return CANCEL;

  const content: Record<string, unknown> = {};
  for (let i = 0; i < n; i++) {
    if (isCancelled()) return CANCEL;
    const field = request.fields[i];
    const answer = await askField(ui, server, field, i, n, isCancelled);
    if (!answer) return CANCEL;
    if (answer.value !== undefined) content[field.name] = answer.value;
  }
  return isCancelled() ? CANCEL : { action: "accept", content };
}

async function askUrl(
  ui: NativeElicitUi,
  request: Extract<NativeElicitRequest, { kind: "url" }>,
  isCancelled: () => boolean,
): Promise<NativeElicitAnswer> {
  const server = cleanLine(request.server, 60);
  let host = request.url;
  try {
    host = new URL(request.url).host;
  } catch {
    // the address was checked before it got here; show it as it is
  }
  const choice = await ui.modal(
    `Open a web page for the MCP server "${server}"?`,
    `${serverWords(request.message)}\n\nThe page is ${host}\n\n${request.url}\n\nIt opens in your browser, not in this editor. Open it only if you expect this from "${server}".`,
    [OPEN, DECLINE],
  );
  // The server gave up while the dialog was open: nothing is opened for it
  if (isCancelled()) return CANCEL;
  if (choice === DECLINE) return DECLINED;
  if (choice !== OPEN) return CANCEL;
  try {
    const target = await ui.resolveExternal(request.url);
    return (await ui.openExternal(target)) ? { action: "accept" } : DECLINED;
  } catch {
    return DECLINED;
  }
}

/** One question from core, asked and answered. */
export function runNativeElicitation(
  ui: NativeElicitUi,
  request: NativeElicitRequest,
  isCancelled: () => boolean,
): Promise<NativeElicitAnswer> {
  return request.kind === "url"
    ? askUrl(ui, request, isCancelled)
    : askForm(ui, request, isCancelled);
}
