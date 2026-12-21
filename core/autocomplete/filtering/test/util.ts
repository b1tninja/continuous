import { expect } from "vitest";
import MockLLM from "../../../llm/llms/Mock";
import { testConfigHandler, testIde } from "../../../test/fixtures";
import { joinPathsToUri } from "../../../util/uri";
import { CompletionProvider } from "../../CompletionProvider";
import { AutocompleteInput } from "../../util/types";

const FIM_DELIMITER = "<|fim|>";

function parseFimExample(text: string): { prefix: string; suffix: string } {
  const [prefix, suffix] = text.split(FIM_DELIMITER);
  return { prefix, suffix };
}

export interface AutocompleteFileringTestInput {
  description: string;
  filename: string;
  input: string;
  llmOutput: string;
  expectedCompletion: string | null | undefined;
  options?: {
    only?: boolean;
  };
}

export async function testAutocompleteFiltering(
  test: AutocompleteFileringTestInput,
) {
  const { prefix, suffix } = parseFimExample(test.input);

  // Setup necessary objects
  // These tests are about what the filters do with the model's output. The product shows what it
  // has once `modelTimeout` (150 ms) has passed, which a machine busy with other work reaches
  // before the mock has finished streaming, cutting the completion short. The mock answers at
  // once, so a limit this far off is never reached on a healthy run.
  const llm = new MockLLM({
    model: "mock",
    autocompleteOptions: { modelTimeout: 60_000 },
  });
  llm.completion = test.llmOutput;
  const ide = testIde;
  const configHandler = testConfigHandler;

  // Create a real file
  const [workspaceDir] = await ide.getWorkspaceDirs();
  const fileUri = joinPathsToUri(workspaceDir, test.filename);
  await ide.writeFile(fileUri, test.input.replace(FIM_DELIMITER, ""));

  // Prepare completion input and provider
  const completionProvider = new CompletionProvider(
    configHandler,
    ide,
    async () => llm,
    () => {},
    async () => [],
  );

  const line = prefix.split("\n").length - 1;
  const character = prefix.split("\n")[line].length;
  const autocompleteInput: AutocompleteInput = {
    isUntitledFile: false,
    completionId: "test-completion-id",
    filepath: fileUri,
    pos: {
      line,
      character,
    },
    recentlyEditedRanges: [],
    recentlyVisitedRanges: [],
  };

  // Generate a completion
  const result = await completionProvider.provideInlineCompletionItems(
    autocompleteInput,
    undefined,
  );

  // Ensure that we return the text that is wanted to be displayed
  expect(result?.completion).toEqual(test.expectedCompletion);
}
