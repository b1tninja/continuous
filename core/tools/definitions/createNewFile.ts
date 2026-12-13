import { ToolPolicy } from "@continuedev/terminal-security";
import { Tool } from "../..";
import { ResolvedPath, resolveInputPath } from "../../util/pathResolver";
import { BUILT_IN_GROUP_NAME, BuiltInToolNames } from "../builtIn";
import { CREATE_FILE_EXAMPLE_CONTENTS } from "./editToolText";
import {
  evaluateFileAccessPolicy,
  type ToolPolicyContext,
} from "../policies/fileAccess";

export const createNewFileTool: Tool = {
  type: "function",
  displayTitle: "Create New File",
  // An overwrite is named as one where the person approves and reads it
  wouldLikeTo:
    "{{#overwrite}}replace all of{{/overwrite}}{{^overwrite}}create{{/overwrite}} {{{ filepath }}}",
  isCurrently:
    "{{#overwrite}}replacing all of{{/overwrite}}{{^overwrite}}creating{{/overwrite}} {{{ filepath }}}",
  hasAlready:
    "{{#overwrite}}replaced all of{{/overwrite}}{{^overwrite}}created{{/overwrite}} {{{ filepath }}}",
  group: BUILT_IN_GROUP_NAME,
  readonly: false,
  isInstant: true,
  function: {
    name: BuiltInToolNames.CreateNewFile,
    description: `Create a new file, or replace all of an existing file you have read in full (overwrite: true). To change part of an existing file, use your find-and-replace edit tool (${BuiltInToolNames.MultiEdit} or ${BuiltInToolNames.SingleFindAndReplace}) instead. For a long file (more than a few hundred lines), create it with the first part, then add each further part with append set to true: a call cut off at the output limit writes nothing.

Example call:
${JSON.stringify({ filepath: "docs/todo.md", contents: CREATE_FILE_EXAMPLE_CONTENTS })}`,
    parameters: {
      type: "object",
      required: ["filepath", "contents"],
      properties: {
        filepath: {
          type: "string",
          description:
            "The path where the new file should be created. Can be a relative path (from workspace root), absolute path, tilde path (~/...), or file:// URI.",
        },
        contents: {
          type: "string",
          description: "The contents to write to the new file",
        },
        append: {
          type: "boolean",
          description:
            "Add contents to the end of a file you already created, instead of creating it.",
        },
        overwrite: {
          type: "boolean",
          description:
            "Replace all of an existing file. For a change, prefer find and replace.",
        },
      },
    },
  },
  defaultToolPolicy: "allowedWithPermission",
  systemMessageDescription: {
    prefix: `To create a NEW file, use the ${BuiltInToolNames.CreateNewFile} tool with the relative filepath and new contents. For example, to create a file located at 'path/to/file.txt', you would respond with:`,
    exampleArgs: [
      ["filepath", "path/to/the_file.txt"],
      ["contents", "Contents of the file"],
    ],
  },
  preprocessArgs: async (args, { ide }) => {
    const filepath = args.filepath as string;
    const resolvedPath = await resolveInputPath(ide, filepath);

    // Store the resolved path info in args for policy evaluation
    return {
      resolvedPath,
    };
  },
  evaluateToolCallPolicy: (
    basePolicy: ToolPolicy,
    _: Record<string, unknown>,
    processedArgs?: Record<string, unknown>,
    context?: ToolPolicyContext,
  ): ToolPolicy => {
    const resolvedPath = processedArgs?.resolvedPath as
      ResolvedPath | null | undefined;
    if (!resolvedPath) return basePolicy;

    return evaluateFileAccessPolicy(
      basePolicy,
      resolvedPath.isWithinWorkspace,
      context,
    );
  },
};
