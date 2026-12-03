## Fixes

- A model's context window and its maximum output length, once learned from the server, no longer overwrite each other. Learning one keeps the other.
- Amazon Bedrock Mantle models behind a custom endpoint no longer inherit the output limit learned from the default endpoint. Each endpoint learns its own.
- Amazon Bedrock Mantle now also lowers an oversized `max_output_tokens` to the model's learned maximum.
