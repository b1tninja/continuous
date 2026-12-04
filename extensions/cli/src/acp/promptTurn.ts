import type { StopHookLoop } from "../hooks/lifecycleHooks.js";
import type { PromptHookOutcome } from "../hooks/promptHook.js";

/** What one ACP prompt turn needs from the hooks and the conversation. */
export interface AcpPromptTurn {
  text: string;
  /** Runs the UserPromptSubmit hooks on the text. */
  submitHooks: (text: string) => Promise<PromptHookOutcome>;
  /** Wraps a turn with the Stop hooks (runTurnWithStopHooks). */
  withStopHooks: (loop: StopHookLoop) => Promise<string | undefined>;
  /** Adds a user message to the conversation. */
  addUserMessage: (text: string) => unknown;
  /** One model turn over the conversation; returns the final text. */
  streamTurn: () => Promise<string | undefined>;
  /** Shows the person a notice in the editor's chat. */
  say: (text: string) => void;
  /** Words for a prompt a hook stopped. */
  describeBlocked: (reason: string) => string;
  cancelled: () => boolean;
}

/**
 * One prompt of an ACP session, with the same hook events as the other
 * surfaces: UserPromptSubmit may stop the prompt or add context to it, and a
 * Stop hook that blocks sends the agent back to work (capped by the shared
 * loop). A stopped prompt is told to the person in the chat, not sent to the
 * model, and the turn ends normally.
 */
export async function runAcpPromptTurn(turn: AcpPromptTurn): Promise<void> {
  const promptHook = await turn.submitHooks(turn.text);
  if (promptHook.blockedReason) {
    turn.say(turn.describeBlocked(promptHook.blockedReason));
    return;
  }
  turn.addUserMessage(promptHook.prompt);
  await turn.withStopHooks({
    runTurn: turn.streamTurn,
    addUserMessage: turn.addUserMessage,
    notice: turn.say,
    cancelled: turn.cancelled,
  });
}
