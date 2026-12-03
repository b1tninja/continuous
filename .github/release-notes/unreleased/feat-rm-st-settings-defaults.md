## Behaviour changes

- A model in `config.yaml` with no max output of your own no longer gets the provider's built-in cap (8,192 for Anthropic) written in as if you had set it. The cap the provider reports, or the published one, applies instead, and the model's Overview names that source.

## Fixes

- watsonx: when no API version is set, the request no longer carries `version=undefined`.
