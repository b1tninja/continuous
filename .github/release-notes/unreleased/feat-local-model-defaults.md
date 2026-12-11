## New

- Basalt is recognised as a local server: Detect names it, its window comes from `/props` and `/v1/models`, its slot count from `/v1/status`, and a model whose template takes a reasoning effort is offered the levels Basalt accepts (none, low, medium, high, max).
- Open-weight models released recently are known by name: a table of the makers' own figures (trained window, sampling defaults, reasoning and tool calls), refreshed weekly and reviewed before it lands. A model its maker lists as able to think shows the thinking controls on any provider (DeepSeek V3.1 and later, GLM 4.5 and later, Kimi K2.5 and later, MiniMax, gpt-oss, Gemma 4, Qwen 3 and others), with thinking off until you turn it on. Its window is used only on the maker's own API, never a reseller's, and on a local server it never sets the window or the output limit.
- A local model's settings are compared with what its server reports. Continuous asks the server's status endpoints in the background at config load and model switch (GETs only), keeps the answer with the field each value came from, and shows it under Models → Configure ("1,048,576 from the server (/props n_ctx)"). A setting that disagrees (a `contextLength` above the server's, a `maxTokens` that cuts replies short, image input with no vision model) gets one plain sentence there and above the chat input, dismissable and shown again only when the values change. `continuous facts` prints the same, and `--refresh` asks the server again.

## Behaviour changes

- A configured `contextLength` larger than the local server's window is no longer used for requests the server would refuse: the server's window is used, and the setting is flagged. Your config is not edited.
- A local model written into the config by hand with no `contextLength` now gets the window its server reports (`n_ctx` in `/props` or `meta.n_ctx` in `/v1/models`) instead of an assumed 128,000. A refusal from Basalt or llama.cpp that names the window teaches it too.
- On a local inference server (one that answers `/props` or `/v1/status`, or lists a runtime window), a model's name no longer sets its window or output limit: a local model called `glm-5-next` or `gpt-4o` does not get the hosted model's figures. A gateway on your network serving hosted models (LiteLLM, Portkey) keeps them.
- With no output limit sent to a local server, Continuous plans for the reply with a tenth of the window (at least 1,000 tokens) instead of a fixed 4,096.
- A `maxTokens` of 4,096 that you set is respected as a limit; it used to be taken for the default and replaced.

## Fixes

- The GLM-5 entry no longer matches names that only contain "glm-5", such as GLM 5.3.
