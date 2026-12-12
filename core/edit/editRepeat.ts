import { callKey } from "../util/stuckSignals";

/**
 * Finds an edit call identical to one that just failed. The IDE's edit tools
 * run in the GUI, outside core's repeat guard (tools/permissions/
 * repeatGuard.ts), and a model told an edit failed often sends the same call
 * again: in the owner's sessions 25 of 394 failed edits were followed at once
 * by the identical call, which failed the same way every time.
 *
 * "Identical" is the tool and its arguments as canonical JSON, so key order
 * does not matter. Only what came since the failure decides whether the
 * repeat can still work:
 *  - a call to a read-only tool in between changes no file, so the repeat
 *    still meets the same text (reading the file and sending the same edit
 *    is the loop this exists for);
 *  - a call that can change files (an edit that succeeded, another tool that
 *    writes, a command) may have changed it, so the count starts again;
 *  - so does a message from the person (they may have changed the file, or
 *    asked for the same edit on purpose).
 * Pure: the caller turns its history into steps.
 */

export type EditStep =
  | {
      kind: "call";
      tool: string;
      args: unknown;
      /** The call ended without changing anything: errored, refused, cancelled. */
      failed: boolean;
      /** The tool cannot change files. */
      readonly: boolean;
      /** What the model was told, for a failed call. */
      result?: string;
      /** The file's text as the call read it, when it was read. */
      fileText?: string;
    }
  | { kind: "user" };

export interface EditRepeat {
  /** Identical calls in a row, the one being checked included. */
  count: number;
  /** The result of the first failure of the run. */
  firstResult: string;
  /** That result's first line: what failed. */
  firstFailure: string;
}

function firstLine(text: string): string {
  return text.split("\n", 1)[0].trim();
}

/**
 * Whether `tool(args)` repeats the failed call(s) just before it. `steps` are
 * oldest first and do not include the call being checked. `fileText` is the
 * file as this call read it, when it was read: an earlier call that read
 * other text met another file, so it is not this call's repeat.
 */
export function editRepeatOf(
  steps: readonly EditStep[],
  tool: string,
  args: unknown,
  fileText?: string,
): EditRepeat | undefined {
  const keyOf = (a: unknown) =>
    callKey({ tool, args: (a ?? {}) as Record<string, unknown> });
  const key = keyOf(args);
  let count = 1;
  let firstResult: string | undefined;
  for (let i = steps.length - 1; i >= 0; i--) {
    const step = steps[i];
    if (step.kind === "user") break;
    if (step.tool === tool && keyOf(step.args) === key) {
      if (!step.failed) break;
      if (
        fileText !== undefined &&
        step.fileText !== undefined &&
        step.fileText !== fileText
      ) {
        break;
      }
      count++;
      firstResult = step.result ?? firstResult;
      continue;
    }
    if (step.readonly) continue;
    break;
  }
  if (count < 2 || firstResult === undefined) return undefined;
  return { count, firstResult, firstFailure: firstLine(firstResult) };
}

/**
 * How many calls to `tool` in a row ended with a result that `matches` says
 * is the same kind of failure (arguments that arrived incomplete, say), the
 * one being answered included. Calls to other tools in between do not break
 * the run; a call to `tool` that ended otherwise, or a message from the
 * person, does.
 */
export function failuresInARow(
  steps: readonly EditStep[],
  tool: string,
  matches: (result: string) => boolean,
): number {
  let count = 1;
  for (let i = steps.length - 1; i >= 0; i--) {
    const step = steps[i];
    if (step.kind === "user") break;
    if (step.tool !== tool) continue;
    if (!step.failed || !step.result || !matches(step.result)) break;
    count++;
  }
  return count;
}
