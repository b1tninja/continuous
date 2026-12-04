import { BaseContextProvider } from "../";
import {
  ContextItem,
  ContextProviderDescription,
  ContextProviderExtras,
} from "../../";
import { getUriDescription } from "../../util/uri";
import { isSecretPath } from "../../util/workspaceContext";

export const SECRET_FILE_NOTICE =
  "This file's name marks it as one that holds secrets, so its contents are not shared. Ask the person to paste what you need.";

class CurrentFileContextProvider extends BaseContextProvider {
  static description: ContextProviderDescription = {
    title: "currentFile",
    displayTitle: "Current File",
    description: "Reference the currently open file",
    type: "normal",
    renderInlineAs: "",
  };

  async getContextItems(
    query: string,
    extras: ContextProviderExtras,
  ): Promise<ContextItem[]> {
    const currentFile = await extras.ide.getCurrentFile();
    if (!currentFile) {
      return [];
    }

    const { relativePathOrBasename, last2Parts, baseName } = getUriDescription(
      currentFile.path,
      await extras.ide.getWorkspaceDirs(),
    );

    let prefix = "This is the currently open file:";
    let name = baseName;

    // This allows frontend to retrieve when using alt + enter or default context with slightly different copy
    if (query === "non-mention-usage") {
      prefix =
        "The following file is currently open. Don't reference it if it's not relevant to the user's message:";
      name = "Active file: " + baseName;
    }

    // A secret file (`.env`, keys, credentials) is named, never read into the prompt (ENV35).
    const body = isSecretPath(currentFile.path)
      ? `${relativePathOrBasename}: ${SECRET_FILE_NOTICE}`
      : `\`\`\`${relativePathOrBasename}\n${currentFile.contents}\n\`\`\``;

    return [
      {
        description: last2Parts,
        content: `${prefix}\n\n${body}`,
        name,
        uri: {
          type: "file",
          value: currentFile.path,
        },
      },
    ];
  }
}

export default CurrentFileContextProvider;
