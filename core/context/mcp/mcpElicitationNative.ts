import { v4 as uuidv4 } from "uuid";

import type {
  ElicitationAsker,
  ElicitationQuestion,
  ElicitationResponse,
  ElicitationUrlQuestion,
} from "./mcpElicitation";
import type { ElicitField } from "./mcpElicitationForm";

/**
 * The asker of a host that can put a question in front of the person with its
 * own, native controls (VS Code: a modal, quick picks and input boxes opened
 * by the extension host). Nothing the model, a tool result or a web page wrote
 * can reach those controls or click them, which the chat's own form cannot
 * promise; the form in the chat stays the way for hosts that have no such UI.
 *
 * Two messages, both from core to the host only (the webview cannot send
 * them): `elicitNative` carries the question and resolves with the answer,
 * `elicitNative/cancel` stops the prompts of a question nobody waits for.
 */

/** A question core puts to the host's native UI. */
export type NativeElicitRequest =
  | {
      kind: "form";
      requestId: string;
      server: string;
      message: string;
      fields: ElicitField[];
      /** False: the form cannot be shown in full, so only Decline is offered */
      complete?: boolean;
    }
  | {
      kind: "url";
      requestId: string;
      server: string;
      message: string;
      /** Checked: https, or http to this machine, no user name or password */
      url: string;
    };

/**
 * Whether this window asks with the host's own controls. VS Code does, unless
 * `CONTINUOUS_MCP_QUESTIONS=chat` keeps the form in the chat (the editor's
 * end-to-end tests drive that form; they cannot press a native dialog).
 */
export function wantsNativeQuestions(
  ideType: string,
  env: Record<string, string | undefined>,
): boolean {
  return (
    ideType === "vscode" &&
    env.CONTINUOUS_MCP_QUESTIONS?.trim().toLowerCase() !== "chat"
  );
}

/** A native form that nobody answers is cancelled after this long. */
export const NATIVE_ANSWER_TIMEOUT_MS = 10 * 60_000;

export interface NativeElicitationDeps {
  /** `elicitNative`: resolves with the person's answer */
  request: (request: NativeElicitRequest) => Promise<unknown>;
  /** `elicitNative/cancel`: close what is open for this question */
  cancel: (requestId: string) => void;
  answerTimeoutMs?: number;
  newId?: () => string;
}

function toResponse(value: unknown, kind: "form" | "url"): ElicitationResponse {
  if (typeof value !== "object" || value === null) return { action: "cancel" };
  const v = value as { action?: unknown; content?: unknown };
  if (v.action === "decline" || v.action === "cancel") {
    return { action: v.action };
  }
  if (v.action !== "accept") return { action: "cancel" };
  if (kind === "url") return { action: "accept" };
  // An accept of a form is an object of answers, never nothing
  return typeof v.content === "object" &&
    v.content !== null &&
    !Array.isArray(v.content)
    ? { action: "accept", content: v.content as Record<string, unknown> }
    : { action: "cancel" };
}

export function createNativeElicitationAsker(
  deps: NativeElicitationDeps,
): ElicitationAsker {
  const timeoutMs = deps.answerTimeoutMs ?? NATIVE_ANSWER_TIMEOUT_MS;
  const newId = deps.newId ?? uuidv4;

  function run(
    build: (requestId: string) => NativeElicitRequest,
    kind: "form" | "url",
    signal: AbortSignal | undefined,
    unasked: ((reason: string) => void) | undefined,
  ): Promise<ElicitationResponse> {
    if (signal?.aborted) return Promise.resolve({ action: "cancel" });
    const requestId = newId();
    return new Promise<ElicitationResponse>((resolve, reject) => {
      let done = false;
      let timer: ReturnType<typeof setTimeout> | undefined;
      const finish = (
        response: ElicitationResponse | Error,
        close: boolean,
      ) => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        signal?.removeEventListener("abort", onAbort);
        if (close) {
          try {
            deps.cancel(requestId);
          } catch {
            // nothing is open any more
          }
        }
        if (response instanceof Error) reject(response);
        else resolve(response);
      };
      // The server gave up: close what is open, quietly
      const onAbort = () => finish({ action: "cancel" }, true);
      signal?.addEventListener("abort", onAbort, { once: true });
      timer = setTimeout(() => {
        try {
          unasked?.(
            `nobody answered within ${Math.round(timeoutMs / 60_000)} minutes, so it was cancelled`,
          );
        } catch {
          // a notice never blocks the answer
        }
        finish({ action: "cancel" }, true);
      }, timeoutMs);
      let sent: Promise<unknown>;
      try {
        sent = Promise.resolve(deps.request(build(requestId)));
      } catch (e) {
        finish(e instanceof Error ? e : new Error(String(e)), false);
        return;
      }
      sent.then(
        (value) => finish(toResponse(value, kind), false),
        (e) => finish(e instanceof Error ? e : new Error(String(e)), true),
      );
    });
  }

  return {
    ask(q: ElicitationQuestion) {
      return run(
        (requestId) => ({
          kind: "form",
          requestId,
          server: q.server,
          message: q.message,
          fields: q.fields,
          complete: q.complete,
        }),
        "form",
        q.signal,
        q.unasked,
      );
    },
    askUrl(q: ElicitationUrlQuestion) {
      return run(
        (requestId) => ({
          kind: "url",
          requestId,
          server: q.server,
          message: q.message,
          url: q.url,
        }),
        "url",
        q.signal,
        q.unasked,
      );
    },
  };
}
