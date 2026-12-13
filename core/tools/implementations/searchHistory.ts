import { ToolImpl } from ".";
import { searchHistoryAnswer } from "../../util/historySearch";
import { getStringArg } from "../parseArgs";
import { HISTORY_TOOL_NAMES, savedSessionHistory } from "./sessionHistory";

/**
 * BM25 search over the saved history of the session the call belongs to
 * (util/historySearch.ts). The answer is capped and each hit names the
 * recall call that returns its full text.
 */
export const searchHistoryImpl: ToolImpl = async (args, extras) => {
  const query = getStringArg(args, "query");
  const history = savedSessionHistory(extras.sessionId);
  return [
    {
      name: "Conversation search",
      description: query,
      content: history
        ? searchHistoryAnswer(history, { query }, HISTORY_TOOL_NAMES)
        : `This conversation has nothing saved to search yet: everything said so far is still in front of you. ${HISTORY_TOOL_NAMES.searchFiles} searches the files.`,
    },
  ];
};
