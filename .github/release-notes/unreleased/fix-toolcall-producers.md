## Fixes

- With an OpenAI model on the Responses API, the arguments of parallel tool calls are no longer mixed: each argument fragment is now tied to its call by the output index the API sends, where it used to go out with no call at all.
- Gemini tool calls through the OpenAI adapters (and a Vertex or Gemini model that runs through the AI SDK) now give every call in a reply its own stream index instead of 0, and the thought signature that follows a call is attached to that call.
- A Gemini function call, or WatsonX tool-call fragments, that arrive with no tool name are no longer passed on as a call with an empty name, which was answered with "There is no tool named .".
