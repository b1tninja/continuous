import {
  argSpans,
  embeddedSpans,
  namedCredential,
  urlCredentialSpans,
} from "./credentialShapes";
import type { McpAround, McpServerDraft } from "./types";
import {
  foreignVariablesIn,
  QUERY_CREDENTIAL,
  secretLookingArgs,
} from "./valueHints";

/*
  Another tool's `${NAME}` where a credential goes, in the arguments or the
  address of a pasted server. "Copy as JSON" writes credentials this way
  (exportMcpServer.ts). The form asks for each one, and what is entered is
  stored as a secret. Other variables (`${workspaceFolder}`, `${HOME}/x`) are
  left as they are.
*/

const VARIABLE = /\$\{(?:(?:env|input):)?([A-Za-z_][\w-]*)(?::-([^}]*))?\}/g;
/** Stands for a variable while its place is judged. */
const SAMPLE = "Zq8vT2mK9pL4xW7nR3sY6uB1";
const FOREIGN_NOTE = "Contains variables that Continuous does not fill in:";

interface Slot {
  start: number;
  end: number;
  variable: string;
}

/** The names "Copy as JSON" gives a credential that has no name of its own. */
const EXPORTED_ARG = /_ARG_\d+(?:_\d+)?$/;

function slotsIn(
  text: string,
  find: (sampled: string) => { start: number; end: number }[],
  byName: (variable: string) => boolean = () => false,
): Slot[] {
  if (!text.includes("${")) return [];
  const out: Slot[] = [];
  for (const m of text.matchAll(VARIABLE)) {
    if (m[2]) continue; // has a default: a setting, not a credential
    const start = m.index!;
    const end = start + m[0].length;
    const sampled = text.slice(0, start) + SAMPLE + text.slice(end);
    const hit =
      byName(m[1]) ||
      find(sampled).some(
        (s) => s.start === start && s.end === start + SAMPLE.length,
      );
    if (hit) out.push({ start, end, variable: m[1] });
  }
  return out;
}

const around = (text: string, s: Slot): McpAround => ({
  before: text.slice(0, s.start),
  after: text.slice(s.end),
  variable: s.variable,
});

function fillArgs(args: string[]) {
  const secretArgs: number[] = [];
  const argsAround: (McpAround & { index: number })[] = [];
  const next = args.map((arg, i) => {
    const slots = slotsIn(
      arg,
      (t) => argSpans(t, args[i - 1] ?? "", i).spans,
      (v) => EXPORTED_ARG.test(v) || namedCredential(v, SAMPLE),
    );
    if (slots.length !== 1) return arg;
    const fixed = around(arg, slots[0]);
    // The text around it goes to the page, so it must hold no credential
    const rest = `${fixed.before}${fixed.after}`;
    if (embeddedSpans(rest).length || secretLookingArgs([arg]).length) {
      return arg;
    }
    secretArgs.push(i);
    argsAround.push({ index: i, ...fixed });
    return "";
  });
  return { next, secretArgs, argsAround };
}

const queryIsChecked = (key: string) =>
  new RegExp(QUERY_CREDENTIAL.source, "i").test(`?${key}=x`);

/** `?token=${X}` becomes `?token=`, which saving refuses until it is filled in. */
function emptyQuery(url: string): { url: string; emptied: string[] } {
  const emptied: string[] = [];
  let out = "";
  let at = 0;
  for (const s of slotsIn(url, urlCredentialSpans)) {
    const key = /[?&]([^=&#?]+)=$/.exec(url.slice(0, s.start))?.[1];
    if (!key || !queryIsChecked(key) || !/^(?:[&#]|$)/.test(url.slice(s.end))) {
      continue;
    }
    out += url.slice(at, s.start);
    at = s.end;
    emptied.push(s.variable);
  }
  return { url: out + url.slice(at), emptied };
}

/** The draft with its credential variables turned into values to fill in. */
export function withVariablesToFill(
  draft: McpServerDraft,
  warnings: string[],
): { draft: McpServerDraft; warnings: string[] } {
  const out: McpServerDraft = { ...draft };
  const asked: string[] = [];
  if (draft.args) {
    const { next, secretArgs, argsAround } = fillArgs(draft.args);
    if (secretArgs.length) {
      Object.assign(out, { args: next, secretArgs, argsAround });
      asked.push(...argsAround.map((a) => a.variable!));
    }
  }
  if (draft.url) {
    const { url, emptied } = emptyQuery(draft.url);
    out.url = url;
    asked.push(...emptied);
  }
  if (!asked.length) return { draft, warnings };
  const left = [
    ...new Set(
      [out.command ?? "", ...(out.args ?? []), out.url ?? "", out.cwd ?? ""]
        .flatMap(foreignVariablesIn)
        .filter((v) => !/^\{?\s*secrets\./.test(v)),
    ),
  ];
  return {
    draft: out,
    warnings: [
      ...warnings.filter((w) => !w.startsWith(FOREIGN_NOTE)),
      `Credentials to fill in (the paste names variables in their place): ${[...new Set(asked)].join(", ")}.`,
      ...(left.length
        ? [
            `${FOREIGN_NOTE} ${left.map((v) => "${" + v + "}").join(", ")}. Replace them with real values.`,
          ]
        : []),
    ],
  };
}
