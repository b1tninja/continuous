import { Tool } from "../..";
import { BUILT_IN_GROUP_NAME, BuiltInToolNames } from "../builtIn";

export const searchHistoryTool: Tool = {
  type: "function",
  displayTitle: "Search History",
  wouldLikeTo: 'search this conversation for "{{{ query }}}"',
  isCurrently: 'searching this conversation for "{{{ query }}}"',
  hasAlready: 'searched this conversation for "{{{ query }}}"',
  readonly: true,
  isInstant: true,
  group: BUILT_IN_GROUP_NAME,
  function: {
    name: BuiltInToolNames.SearchHistory,
    description: `Search this conversation's earlier messages and tool results by keyword, including what a summary replaced. Returns short excerpts with ids; ${BuiltInToolNames.Recall} returns the full text of an id. This searches the conversation, not the files.`,
    parameters: {
      type: "object",
      required: ["query"],
      properties: {
        query: {
          type: "string",
          description:
            "Two to five words the message or output would contain: a file name, a function name, part of an error.",
        },
      },
    },
  },
  defaultToolPolicy: "allowedWithoutPermission",
  toolCallIcon: "MagnifyingGlassIcon",
};
