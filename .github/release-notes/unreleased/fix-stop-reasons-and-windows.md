## Fixes

- An empty reply that a Bedrock guardrail or content filter held back is no longer asked for a second time. The repeat was filtered again.
- When a reply comes back empty because it was filtered, blocked by a guardrail or refused, the chat says so instead of only saying the model stopped.
- Gemini models, direct and through Vertex AI, now report why a reply stopped: an output limit or a safety filter is named as such. Before, every Gemini reply looked like an ordinary stop, so an empty one was asked for again and the message did not name the limit.
- Stop reasons are recognised whatever case the provider writes them in.
- vLLM and Hugging Face TGI: a server that does not report its context window no longer leaves the model with an unusable window. The window stays as it was.
- Hugging Face TGI, Cerebras and CometAPI: a context length you set in the config is kept. Before, the provider's own number replaced it.
- Msty: the output cap is fitted to the context window Msty is sent, as it is for Ollama.
