import { maskCommandForDisplay } from "../../tools/permissions/displayMask";
import { masksSecrets } from "../../tools/permissions/maskSecrets";

import {
  argSpans,
  type CredentialSpan,
  decodedUrlPart,
  replaceSpans,
  urlCredentialSpans,
} from "./credentialShapes";
import {
  HIDDEN_VALUE,
  maskUrlForDisplay,
  secretLookingArgs,
} from "./valueHints";

/*
  What a person is shown of a server's arguments and address. Everything
  "Move to secrets" would move (credentialShapes.ts) is hidden here too, so a
  credential that was moved does not come back on screen once its reference
  is filled in. Follows the `mask-secrets` switch.
*/

const hide = (text: string, spans: CredentialSpan[]) =>
  replaceSpans(text, spans, () => HIDDEN_VALUE);

const spansOfArg = (args: string[], i: number) =>
  typeof args[i] === "string" && masksSecrets()
    ? argSpans(args[i], String(args[i - 1] ?? ""), i).spans
    : [];

/** Indexes of the arguments to hide. */
export function hiddenArgs(args: string[]): number[] {
  const hidden = new Set(secretLookingArgs(args));
  args.forEach((_a, i) => {
    if (!hidden.has(i) && spansOfArg(args, i).length) hidden.add(i);
  });
  return [...hidden].sort((a, b) => a - b);
}

/** One hidden argument as it is shown. */
export function shownArg(args: string[], i: number): string {
  const masked = maskCommandForDisplay(args[i]);
  const shown = hide(masked, spansOfArg([...args.slice(0, i), masked], i));
  return shown === args[i] ? HIDDEN_VALUE : shown;
}

export function shownUrl(url: string): string {
  const masked = maskUrlForDisplay(url);
  return masksSecrets() ? hide(masked, urlCredentialSpans(masked)) : masked;
}

/** A saved entry's command line or address, before the display mask. */
export function shownTarget(
  entry: Record<string, unknown>,
  target: string,
): string {
  if (!masksSecrets()) return target;
  if (typeof entry.command !== "string") {
    return hide(target, urlCredentialSpans(target));
  }
  const args = Array.isArray(entry.args) ? entry.args.map(String) : [];
  const extra = args.map((a, i) => hide(a, spansOfArg(args, i)));
  return extra.every((a, i) => a === args[i])
    ? target
    : [entry.command, ...extra].join(" ");
}

/** The credentials in arguments and an address, to scrub from messages. */
export function credentialsIn(args: string[], url: string): string[] {
  const parts = (text: string, spans: CredentialSpan[]) =>
    spans.map((s) => text.slice(s.start, s.end));
  return [
    ...args.flatMap((a, i) =>
      typeof a === "string"
        ? parts(a, argSpans(a, String(args[i - 1] ?? ""), i).spans)
        : [],
    ),
    ...(url ? parts(url, urlCredentialSpans(url)) : []).flatMap((v) => [
      v,
      decodedUrlPart(v),
    ]),
  ];
}
