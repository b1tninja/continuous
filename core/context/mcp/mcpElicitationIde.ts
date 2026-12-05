import { v4 as uuidv4 } from "uuid";

import type {
  ElicitationAsker,
  ElicitationQuestion,
  ElicitationResponse,
} from "./mcpElicitation";
import type { ElicitField } from "./mcpElicitationForm";

/**
 * The asker of an IDE-hosted core (VS Code, JetBrains): the form is shown in
 * the chat of the extension's webview. Four messages carry it, so nothing
 * depends on a reply travelling back along the request (JetBrains does not
 * relay a webview's reply to core):
 *
 *   core -> webview  `mcp/elicit`           the form
 *   webview -> core  `mcp/elicit/ack`       "it is on screen"
 *   webview -> core  `mcp/elicit/answer`    the person's answer
 *   core -> webview  `mcp/elicit/withdraw`  take the form down
 *
 * The IDE never holds a server on a form nobody sees: no ack within
 * `ACK_TIMEOUT_MS` (no webview, a closed panel) or no answer within
 * `ANSWER_TIMEOUT_MS` resolves `cancel` and withdraws the form, and so does an
 * abort of the request's `signal` (the server gave up). The Questions level is
 * applied before an asker is reached (`resolveElicitation`): at Delegate nobody
 * is asked, so this asker keeps no level of its own.
 */

/** A webview that has not shown the form after this long is not there. */
export const ACK_TIMEOUT_MS = 10_000;
/** A form nobody answers is cancelled after this long. */
export const ANSWER_TIMEOUT_MS = 10 * 60_000;

/** What the webview is shown (`mcp/elicit`). */
export interface McpElicitRequest {
  requestId: string;
  server: string;
  message: string;
  fields: ElicitField[];
}

export interface IdeElicitationDeps {
  sendElicit: (request: McpElicitRequest) => void;
  sendWithdraw: (requestId: string) => void;
  ackTimeoutMs?: number;
  answerTimeoutMs?: number;
  newId?: () => string;
}

export interface IdeElicitationAsker extends ElicitationAsker {
  /** `mcp/elicit/ack` */
  acknowledge(requestId: string): void;
  /** `mcp/elicit/answer`. False when no such form is waiting. */
  answer(requestId: string, response: unknown): boolean;
  /** Forms waiting for an answer (for tests and diagnostics) */
  pending(): number;
}

interface Waiting {
  settle: (response: ElicitationResponse) => void;
  acknowledge: () => void;
}

function isResponse(value: unknown): value is ElicitationResponse {
  if (typeof value !== "object" || value === null) return false;
  const v = value as { action?: unknown; content?: unknown };
  if (v.action === "decline" || v.action === "cancel") return true;
  return (
    v.action === "accept" &&
    typeof v.content === "object" &&
    v.content !== null &&
    !Array.isArray(v.content)
  );
}

export function createIdeElicitationAsker(
  deps: IdeElicitationDeps,
): IdeElicitationAsker {
  const waiting = new Map<string, Waiting>();
  const ackMs = deps.ackTimeoutMs ?? ACK_TIMEOUT_MS;
  const answerMs = deps.answerTimeoutMs ?? ANSWER_TIMEOUT_MS;
  const newId = deps.newId ?? uuidv4;

  return {
    ask(question: ElicitationQuestion): Promise<ElicitationResponse> {
      if (question.signal?.aborted) {
        return Promise.resolve({ action: "cancel" });
      }
      const requestId = newId();
      return new Promise<ElicitationResponse>((resolve) => {
        let ackTimer: ReturnType<typeof setTimeout> | undefined;
        let answerTimer: ReturnType<typeof setTimeout> | undefined;
        let finished = false;
        const onAbort = () => finish({ action: "cancel" }, true);
        const finish = (response: ElicitationResponse, withdraw: boolean) => {
          if (finished) return;
          finished = true;
          clearTimeout(ackTimer);
          clearTimeout(answerTimer);
          question.signal?.removeEventListener("abort", onAbort);
          waiting.delete(requestId);
          if (withdraw) {
            try {
              deps.sendWithdraw(requestId);
            } catch {
              // nobody is there to withdraw it from
            }
          }
          resolve(response);
        };
        waiting.set(requestId, {
          settle: (response) => finish(response, false),
          acknowledge: () => clearTimeout(ackTimer),
        });
        question.signal?.addEventListener("abort", onAbort, { once: true });
        ackTimer = setTimeout(() => finish({ action: "cancel" }, true), ackMs);
        answerTimer = setTimeout(
          () => finish({ action: "cancel" }, true),
          answerMs,
        );
        try {
          deps.sendElicit({
            requestId,
            server: question.server,
            message: question.message,
            fields: question.fields,
          });
        } catch {
          finish({ action: "cancel" }, false);
        }
      });
    },

    acknowledge(requestId) {
      waiting.get(requestId)?.acknowledge();
    },

    answer(requestId, response) {
      const entry = waiting.get(requestId);
      if (!entry) return false;
      // What is not an answer is a dismissal: never an accept of nothing
      entry.settle(isResponse(response) ? response : { action: "cancel" });
      return true;
    },

    pending: () => waiting.size,
  };
}
