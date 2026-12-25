import { ToolImpl } from ".";
import { fetchSearchResults } from "../../context/providers/webSearchBackend";
import { getWebConfig } from "../../util/webConfig";
import { getStringArg } from "../parseArgs";
import { spotlightItems } from "./fetchUrlContent";

const DEFAULT_WEB_SEARCH_CHAR_LIMIT = 8000;

export const searchWebImpl: ToolImpl = async (args, extras) => {
  const query = getStringArg(args, "query");

  // The provider in force (web.search); the count is web.search.maxResults, default 5
  const webResults = await fetchSearchResults(query, undefined, extras.fetch, {
    callId: extras.toolCallId,
  });

  const mark = getWebConfig().spotlight;

  // Track truncated results
  const truncatedResults: string[] = [];

  // Check and truncate each result
  const processedResults = webResults.map((result, index) => {
    if (result.content.length > DEFAULT_WEB_SEARCH_CHAR_LIMIT) {
      // The warning is outside the markers, so it carries no page text
      truncatedResults.push(
        (!mark && (result.name || result.description)) ||
          `Result #${index + 1}`,
      );
      return {
        ...result,
        content: result.content.substring(0, DEFAULT_WEB_SEARCH_CHAR_LIMIT),
      };
    }
    return result;
  });

  // Add truncation warning if needed
  if (truncatedResults.length > 0) {
    processedResults.push({
      name: "Truncation warning",
      description: "",
      content: `The content from the following search results was truncated because it exceeded the ${DEFAULT_WEB_SEARCH_CHAR_LIMIT} character limit: ${truncatedResults.join(", ")}. For more detailed information, consider refining your search query.`,
    });
  }

  // Titles, URLs and snippets are the search engine's text, which anyone can
  // write into: they go between the session's markers like a fetched page
  return mark
    ? spotlightItems(
        processedResults,
        "web search results",
        undefined,
        "Web search result",
      )
    : processedResults;
};
