## New

- The **Thinking** menu shows for a model on a local server that nothing says thinks or not. It starts on **Server default (unspecified)**, which sends nothing, so the server's chat template decides; Off and the levels are sent when chosen. Where the server states the model's default it is named instead, such as **Server default (thinking on)**.
- What a local server says about a model's thinking decides whether the menu shows: Ollama's `/api/show`, LM Studio's `/api/v1/models` and `/props`. A model the server says does not think gets no menu, whatever its name.
- **Max** is offered for a model on Basalt, which takes it.

## Fixes

- Off and the thinking levels are sent in the fields each local server reads: LM Studio and Ollama's `/v1` get `reasoning_effort: none` for Off (they ignore `chat_template_kwargs`, so Off did nothing there); vLLM, SGLang and TabbyAPI get `enable_thinking: true` with a level, for templates that start with thinking off, and are never sent `reasoning_effort: none`, which gpt-oss refuses with a 400.
- Ollama's native provider sends gpt-oss the level it names instead of `think: true`, never sends `think` to a model without the thinking capability, and when Ollama refuses `think` it sends the request once more without it and remembers the model.
- A config's `chat_template_kwargs` no longer drops the `enable_thinking: false` that titles, Edit and Tab send; its keys are merged, the config's winning.
- A Strata server that was not up when the editor first asked is asked again, instead of being taken as not Strata for the rest of the session.
- In the CLI, a mode's `reasoningEffort: off` now turns thinking off on a local server, and a level is sent only where the server takes one. A reply whose `<think>` the chat template opened shows as thinking in the CLI too.
