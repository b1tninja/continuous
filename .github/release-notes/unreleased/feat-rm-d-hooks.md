## New

- A `SessionStart` hook can now add context to the conversation: what the hook prints, or the `additionalContext` in its JSON answer, is added to the first message you send in the session.
- Every hook now receives a `timestamp` and, once a model is chosen, the model's id as `model`.
