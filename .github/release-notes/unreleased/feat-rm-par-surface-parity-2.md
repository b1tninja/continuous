## Behaviour changes

- `continuous acp` now runs your UserPromptSubmit and Stop hooks, as the terminal agent, `-p` and `serve` already do. A hook that stops a prompt is reported in the editor's chat and the prompt is not sent to the model.
