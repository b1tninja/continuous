## Fixes

- Cohere, Ollama and WatsonX now report why a reply stopped. Before, the reason was thrown away, so an empty reply from these providers could not say whether it hit the output limit.
- The chat debug log recognises an output-limit stop whatever case the provider writes it in ("LENGTH" and "MAX_TOKENS" as well as "length" and "max_tokens").
- Ollama and Msty: a "not enough context" error no longer says the window is a guess when it is the window really sent to the server.
