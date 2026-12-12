import { ToolImpl } from ".";
import { recallMasked } from "../../util/contextAgeing";
import { pagedAnswer, resolveRecall } from "../../util/historyRecall";
import { getStringArg } from "../parseArgs";
import { HISTORY_TOOL_NAMES, savedSessionHistory } from "./sessionHistory";

/**
 * Returns an earlier tool result or message of this conversation by its id.
 * The saved session answers first (util/historyRecall.ts), so an id still
 * works after a compaction and after the editor is restarted; this
 * process's recall store (util/contextAgeing.ts) answers a `mask-` handle
 * and a conversation that has not been saved.
 */
export const recallImpl: ToolImpl = async (args, extras) => {
  const id = getStringArg(args, "id").trim();
  const line = Number(args?.line);
  const request = { id, ...(Number.isFinite(line) && line > 0 && { line }) };
  const item = (content: string) => [
    { name: "Recalled from this conversation", description: id, content },
  ];

  const history = savedSessionHistory(extras.sessionId);
  const fromSession = history
    ? resolveRecall(history, request, HISTORY_TOOL_NAMES)
    : undefined;
  if (fromSession?.found) return item(fromSession.text);

  const body = recallMasked(id);
  if (body !== undefined) {
    return item(pagedAnswer(id, id, "", body, request, HISTORY_TOOL_NAMES));
  }
  return item(
    fromSession?.text ??
      `This conversation has nothing saved to read ${id} from yet. If it was a file, ${HISTORY_TOOL_NAMES.readFile} reads it as it is now; if it was a command's output, run the command.`,
  );
};
