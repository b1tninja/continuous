## New

- **The context window is detected for far more models.** The Bedrock model cards (124 of them) now provide the window and output limit for every Bedrock and Bedrock Mantle model, and for the same open-weight model served by another hosted provider (OpenRouter, Together and the like, matched by family name: `Qwen/Qwen3-Coder-30B-A3B-Instruct`, `openai/gpt-oss-120b:free`). A local server (Ollama, LM Studio, llama.cpp, vLLM) still reports its own window. `node --use-system-ca scripts/update-bedrock-model-cards.mjs` refreshes the table.
- **The context length slider moves between sizes, not through every number.** It stops at 4K, 8K, 16K, 32K, 64K, 128K, 200K, 256K, 512K, 1M and 2M, plus the model's own window and the value now. The number box still takes any value.
- **Change the window from the context details.** The context meter's panel has a Window slider that saves `contextLength` on the model's entry when you let go.
- **A tip when your window differs from the model's.** A `contextLength` saved in your config that no longer matches the window detected for the model shows in the tips button: Sonnet 4.6 added at 200K stays at 200K after it was published at 1M. It does not appear for local servers.

## Behaviour changes

- **A model with no known window is assumed to have 128,000 tokens, not 32,768.** 128,000 is the most common window on the Bedrock model cards. A model with less is corrected by the provider's first refusal, and `contextLength` still sets it. Ollama keeps its own 8,192 default, because there the window is what the request asks the server to load.

## Fixes

- **Sonnet 4.6 and Opus 4.6 are 1M, not 200K.** The Anthropic table had them at 200K and 64K output; Anthropic's models page says 1M and 128K. Opus 4.7 and 4.8 matched the Opus 4 pattern and got 200K with an 8,192 output cap. Opus 5, Sonnet 5, Fable 5 and 5.2 and Mythos 5.x were not listed at all and fell to the default. The Add Model catalog also wrote 200K into the config for Sonnet 4.6, Opus 4.6 and Bedrock Sonnet 4.6, which overrode detection: **a model you already added keeps the 200K it was saved with**; the tips button now says so, and "Use default" clears it.
