## Behaviour changes

- The terminal agent downloads OpenRouter's public model list only while one of your configured models uses the `openrouter` provider. With Bedrock, local or other providers only, it no longer contacts `openrouter.ai` at start-up. `continuous models refresh` still downloads it when you ask. The IDE extensions are unchanged.
- The community catalogue (models.dev) is no longer downloaded for a model it could not price: one served from this machine or the local network, or one under a provider models.dev does not list (LM Studio, llama.cpp, Ollama and the like).

## New

- `continuous doctor network` lists the two hosts the terminal agent contacts on its own (`openrouter.ai` and `models.dev`), when each is contacted under your model information setting, and how to turn them off.

## Fixes

- Bedrock's Ministral 3 models (`mistral.ministral-3-14b-instruct`, `mistral.ministral-3-8b-instruct`, `mistral.ministral-3-3b-instruct`) have a price, from the AWS Price List for us-east-1: $0.20, $0.15 and $0.10 per million tokens, the same for input and output. Their cost read as unknown before, which also sent the terminal agent to models.dev for an estimate.
