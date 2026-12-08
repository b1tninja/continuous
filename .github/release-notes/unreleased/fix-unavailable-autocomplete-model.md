## New

- **A role can have no model.** Settings > Models offers None for Autocomplete, Edit, Apply, Embed and Rerank. For Edit and Apply, None uses the Chat model.

## Behaviour changes

- **An autocomplete model that does not answer is retried less often.** Autocomplete and Next Edit wait 5 seconds after a failed request, then longer each time up to 5 minutes. A completion you trigger yourself is still sent at once. VS Code says so once, with buttons to retry, choose another model or use none, and the status bar shows a warning until the model answers.

## Fixes

- **A cancelled or cut-off tool call no longer breaks the rest of the session.** Its half-written arguments were sent again with every later request, and a server that reads them, llama.cpp among them, refused each one with HTTP 400. They are now sent as `{}` to OpenAI-compatible servers, as they already were to Anthropic, Bedrock and Gemini.
