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
 * The IDE never holds a server on a form nobody sees. The ack clock starts
 * once the message was delivered to a live webview (the host's send resolves),
 * or `DELIVERY_BOUND_MS` after the send for a host that never reports delivery
 * (JetBrains); the webview acks as soon as its always-mounted listener has
 * queued the form, wherever the person is in the extension. No ack within
 * `ACK_TIMEOUT_MS` or no answer within `ANSWER_TIMEOUT_MS` resolves `cancel`
 * and withdraws the form, and says so (`question.unasked`); an abort of the
 * request's `signal` (the server gave up) does the same quietly. The Questions level is
 * applied before an asker is reached (`resolveElicitation`): at Delegate nobody
 * is asked, so this asker keeps no level of its own.
 */

/** A webview that has not shown the form after this long is not there. */
export const ACK_TIMEOUT_MS = 10_000;
/** A host that never says "delivered" starts the ack clock after this long. */
export const DELIVERY_BOUND_MS = 30_000;
/** A form nobody answers is cancelled after this long. */
export const ANSWER_TIMEOUT_MS = 10 * 60_000;

/** What the webview is shown (`mcp/elicit`). */
export interface McpElicitRequest {
  requestId: string;
  server: string;
  message: string;
  fields: ElicitField[];
  /** False: the form could not be shown in full, so only Decline is offered */
  complete?: boolean;
}

/** What a host's send of `mcp/elicit` can answer when nobody could take it. */
export const UNDELIVERED = "undelivered";

export interface IdeElicitationDeps {
  /**
   * Hands the form to the webview. A promise resolves when a live webview has
   * it (`UNDELIVERED` when there is none); a host without one returns void.
   */
  sendElicit: (request: McpElicitRequest) => void | Promise<unknown>;
  deliveryBoundMs?: number;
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
  const deliveryMs = deps.deliveryBoundMs ?? DELIVERY_BOUND_MS;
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
        let deliveryTimer: ReturnType<typeof setTimeout> | undefined;
        let finished = false;
        let acked = false;
        const onAbort = () => finish({ action: "cancel" }, true);
        const giveUp = (reason: string, withdraw: boolean) => {
          if (finished) return;
          try {
            question.unasked?.(reason);
          } catch {
            // a notice never blocks the answer
          }
          finish({ action: "cancel" }, withdraw);
        };
        const startAckClock = () => {
          if (finished || acked || ackTimer) return;
          ackTimer = setTimeout(
            () =>
              giveUp(
                `no chat showed it within ${Math.round(ackMs / 1000)} seconds, so it was cancelled`,
                true,
              ),
            ackMs,
          );
        };
        const finish = (response: ElicitationResponse, withdraw: boolean) => {
          if (finished) return;
          finished = true;
          clearTimeout(ackTimer);
          clearTimeout(answerTimer);
          clearTimeout(deliveryTimer);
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
          acknowledge: () => {
            acked = true;
            clearTimeout(ackTimer);
            clearTimeout(deliveryTimer);
          },
        });
        question.signal?.addEventListener("abort", onAbort, { once: true });
        answerTimer = setTimeout(
          () =>
            giveUp(
              `nobody answered within ${Math.round(answerMs / 60_000)} minutes, so it was cancelled`,
              true,
            ),
          answerMs,
        );
        try {
          const sent = deps.sendElicit({
            requestId,
            server: question.server,
            message: question.message,
            fields: question.fields,
            complete: question.complete,
          });
          if (sent && typeof (sent as Promise<unknown>).then === "function") {
            // A host that reports delivery starts the ack clock then; one that
            // never reports it starts it after the delivery bound
            deliveryTimer = setTimeout(startAckClock, deliveryMs);
            (sent as Promise<unknown>).then(
              (result) => {
                if (result === UNDELIVERED) {
                  giveUp(
                    "the chat is not open in this window, so it could not be shown",
                    false,
                  );
                } else {
                  clearTimeout(deliveryTimer);
                  startAckClock();
                }
              },
              () => giveUp("the chat could not be reached", false),
            );
          } else {
            startAckClock();
          }
        } catch {
          giveUp("the chat could not be reached", false);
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
