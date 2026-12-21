import {
  MockIdeMessenger,
  ScriptedStream,
  lastUserMessageIncludes,
} from "../../context/MockIdeMessenger";

export interface ScriptedTurn {
  /** Text the turn's last user message contains. */
  prompt: string;
  /** Assistant text streamed for it. */
  reply: string;
}

/**
 * Script one held stream per turn, keyed by prompt text. Returns the handles in
 * the order given, so a test releases them in whatever order it chooses.
 */
export function scriptTurns(
  ideMessenger: MockIdeMessenger,
  turns: ScriptedTurn[],
): ScriptedStream[] {
  return turns.map((turn) =>
    ideMessenger.scriptStream(lastUserMessageIncludes(turn.prompt), [
      { role: "assistant", content: turn.reply },
    ]),
  );
}

/** Release the given streams one after another, in the order listed. */
export async function releaseInOrder(
  streams: ScriptedStream[],
  settle: () => Promise<void> = () => Promise.resolve(),
): Promise<void> {
  for (const stream of streams) {
    stream.release();
    await settle();
  }
}
