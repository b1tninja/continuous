## New

- `continuous facts [--model name] [--provider P] [--api-base URL] [--json]` shows what is known about each model's provider, engine and API surface: every fact with its value, which layer answered it (your test, the provider, the model family), how sure it is, where it came from, when it was read, and whether it is out of date. A fact nothing knows says "unspecified". It sends no request.
