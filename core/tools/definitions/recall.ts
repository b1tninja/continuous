import { Tool } from "../..";
import { BUILT_IN_GROUP_NAME, BuiltInToolNames } from "../builtIn";

export const recallTool: Tool = {
  type: "function",
  displayTitle: "Recall",
  wouldLikeTo: "read {{{ id }}} of this conversation again",
  isCurrently: "reading {{{ id }}} of this conversation again",
  hasAlready: "read {{{ id }}} of this conversation again",
  readonly: true,
  isInstant: true,
  group: BUILT_IN_GROUP_NAME,
  function: {
    name: BuiltInToolNames.Recall,
    description: `Return the full text of an earlier tool result (id r12) or message (id m40) of this conversation. The id comes from a "[tool result masked ...]" placeholder or from ${BuiltInToolNames.SearchHistory}.`,
    parameters: {
      type: "object",
      required: ["id"],
      properties: {
        id: {
          type: "string",
          description: "The id, for example r12.",
        },
        line: {
          type: "number",
          description: "First line to return, for a long text. Defaults to 1.",
        },
      },
    },
  },
  defaultToolPolicy: "allowedWithoutPermission",
  toolCallIcon: "ArrowUturnLeftIcon",
};
