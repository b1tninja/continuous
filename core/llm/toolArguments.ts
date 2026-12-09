/**
 * Tool call arguments that are not JSON: said once per call, and marked in
 * what is sent again, so the failure can be found later. The arguments
 * themselves are never logged (they can hold file contents and secrets).
 * The webview loads this too, so it uses the console and nothing from Node.
 */

/** Where parsing failed, or undefined when the arguments parse. */
export function argumentsProblem(args: string): string | undefined {
  try {
    JSON.parse(args);
    return undefined;
  } catch (e) {
    const at = /position (\d+)/.exec(String((e as Error).message))?.[1];
    return `position ${at ?? args.length} of ${args.length}`;
  }
}

const reported = new Set<string>();

/** For tests. */
export function resetReportedToolCalls(): void {
  reported.clear();
}

export function reportUnparsedCall(call: {
  where: "reply" | "history";
  name?: string;
  id?: string;
  model?: string;
  stopReason?: string;
  problem: string;
}): void {
  // The history is sent again with every request: one line per call
  const key = `${call.where}:${call.id ?? ""}:${call.name ?? ""}:${call.problem}`;
  if (reported.has(key)) return;
  reported.add(key);
  const facts = [
    `tool=${call.name ?? "?"}`,
    `call=${call.id ?? "?"}`,
    call.model ? `model=${call.model}` : "",
    call.where === "reply" ? `stop=${call.stopReason ?? "none"}` : "",
  ].filter(Boolean);
  console.warn(
    `[tool-args-parse-error] ${call.where}: arguments are not valid JSON at ${call.problem} (${facts.join(" ")})`,
  );
}

/**
 * A past call's arguments as they may be sent again. A reply that was
 * cancelled or cut off leaves half a JSON document in the history, and a
 * server that parses it would refuse every later request of the session. The
 * marker is the same on every request, so the prompt cache holds.
 */
export function replayableArguments(
  args: string | undefined,
  call: { name?: string; id?: string } = {},
): string {
  if (!args) return "{}";
  const problem = argumentsProblem(args);
  if (!problem) return args;
  reportUnparsedCall({ where: "history", ...call, problem });
  return JSON.stringify({
    _parse_error: `arguments were not valid JSON (${problem})`,
  });
}

interface CallDelta {
  index?: number;
  id?: string;
  function?: { name?: string; arguments?: string };
}

/** Gathers a reply's tool calls, to say which did not parse and why it ended. */
export class ReplyToolCalls {
  private calls = new Map<
    number,
    { id?: string; name?: string; args: string }
  >();

  add(deltas: CallDelta[] | undefined): void {
    deltas?.forEach((delta, i) => {
      const index = delta.index ?? i;
      const call = this.calls.get(index) ?? { args: "" };
      call.id ??= delta.id || undefined;
      call.name ??= delta.function?.name || undefined;
      call.args += delta.function?.arguments ?? "";
      this.calls.set(index, call);
    });
  }

  report(model: string | undefined, stopReason: string | undefined): void {
    for (const { id, name, args } of this.calls.values()) {
      const problem = args ? argumentsProblem(args) : undefined;
      if (problem) {
        reportUnparsedCall({
          where: "reply",
          id,
          name,
          model,
          stopReason,
          problem,
        });
      }
    }
  }
}
