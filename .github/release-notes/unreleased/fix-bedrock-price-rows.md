## Fixes

- Bedrock now shows a cost for 42 more models (the Llama 3 family, Gemma, DeepSeek R1 and V3.1, Qwen3 235B, Coder 480B and Next 80B, Kimi K2 Thinking and K3, Amazon Ergo, Grok 4.3, GLM 4.7, MiniMax M2, Devstral, Magistral, Voxtral, Nemotron Nano, GPT OSS Safeguard and others), read from the AWS Price List.
- A Grok 4.6 or 4.7 model ID with no region prefix is now priced at the in-region rate ($2.20 in, $6.60 out per million tokens) instead of the global one ($2, $6); a `global.` profile stays at the global rate.
