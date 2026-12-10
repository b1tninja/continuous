## New

- Basalt is recognised as a local server: Detect names it, its window comes from `/props` and `/v1/models`, its slot count from `/v1/status`, and a model whose template takes a reasoning effort is offered the levels Basalt accepts (none, low, medium, high, max).

- Open-weight models released recently are known by name: a table of the makers' own figures (trained window, sampling defaults, reasoning and tool calls), refreshed weekly by a reviewed pull request. On a local server it decides behaviour only, never the window or the output limit.

## Behaviour changes

- A local model written into the config by hand with no `contextLength` now gets the window its server reports (`n_ctx` in `/props` or `meta.n_ctx` in `/v1/models`) instead of an assumed 128,000. A refusal from Basalt or llama.cpp that names the window teaches it too.
- On a local OpenAI-compatible server, a model's name no longer sets its window or output limit: a local model called `glm-5-next` or `gpt-4o` does not get the hosted model's figures.
- With no output limit sent to a local server, Continuous plans for the reply with a tenth of the window (at least 1,000 tokens) instead of a fixed 4,096.
- A `maxTokens` of 4,096 that you set is respected as a limit; it used to be taken for the default and replaced.

## Fixes

- The GLM-5 entry no longer matches names that only contain "glm-5", such as GLM 5.3.
