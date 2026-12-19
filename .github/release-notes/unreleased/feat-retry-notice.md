## New

{/* The retry notice: core/llm/retryNotice.ts, gui/src/util/streamActivity.ts */}

- When a model request is refused with a rate limit, an overloaded server or a dropped connection, the line beside Stop says so while Continuous waits to try again, with the wait counting down and which attempt comes next, for example "Rate limited: retrying in 8 s (attempt 2 of 5)". The numbers are the ones Continuous uses; when the next attempt starts, the line goes back to what the agent is doing. Providers reached through the OpenAI SDK retry a refused request inside the SDK first, without the line; a dropped connection shows it for every provider.

## Fixes

- When every attempt fails, the error says how many attempts were made, how long was spent waiting between them and the last HTTP status, and what could give a different answer: waiting, another model, or more quota on the account.
- For providers Continuous calls directly, such as Anthropic and Ollama, the server's Retry-After is now honoured and a 503 is retried like a 429 or 529. Before, the status and the header were lost on the way to the retry, so the wait ignored what the server asked for.
