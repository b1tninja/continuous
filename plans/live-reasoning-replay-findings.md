# Live findings: reasoning replay on Bedrock Mantle (Daybreak Blue)

Run id `live-bedrock-mantle-2026-12-29`. Raw `POST https://bedrock-mantle.us-east-2.api.aws/openai/v1/responses`, model `openai.gpt-daybreak-blue-5.6-sol`, `store: false`, `include: ["reasoning.encrypted_content"]`, `reasoning.effort: "medium"`, three tools, `parallel_tool_calls: false`. Synthetic task: fix a README typo and a package.json path in an in-memory repo, reported at the end (a loop of 8 turns when it goes well). No session content and no key were written anywhere. The probe scripts were temporary and are not kept.

What the history sent back to Mantle contained, per variant, 8 loops each:

| Variant                                                                      | Loops that finished correctly | HTTP errors                          |
| ---------------------------------------------------------------------------- | ----------------------------- | ------------------------------------ |
| Reasoning items left out (what the Mantle adapter sends today)               | 8 of 8                        | 0                                    |
| Reasoning items sent back as received                                        | 8 of 8                        | 0                                    |
| Reasoning items sent back with `encrypted_content` removed                   | 8 of 8                        | 0                                    |
| Reasoning items sent back with `encrypted_content` damaged                   | 0 of 8                        | 8: `400 invalid encrypted reasoning` |
| Replayed, then an earlier tool result changed after turn 3 (a prefix change) | 8 of 8                        | 0                                    |

An earlier, unrecorded A/B on two other tasks (a computed answer from six files, and the same edit task), 72 loops, also found no difference between leaving reasoning out and sending it back (all correct, same turn counts).

## What this says

- Mantle does **not** require reasoning to be sent back. OpenAI's own guide says reasoning items "must" be passed back with tool outputs; Mantle accepted history without them in 16 of 16 loops here.
- Mantle accepts reasoning sent back, and also accepts an item with no `encrypted_content`.
- Mantle **validates** what it is given. A damaged item is a hard `400 invalid encrypted reasoning`, not something it ignores. A stale or foreign item (another model, an old session, a changed account) is therefore a risk if it is replayed.
- A prefix change did not raise an error, and the response carried no `input_transformations` field (the fields seen are listed in the run notes below). Whether Mantle silently dropped reasoning after the change is not known: the loops finished either way.
- These tasks are 7 to 8 turns. A benefit of replay on long sessions is neither shown nor ruled out.

## Long run: does replay help over about 28 turns? (run `live-bedrock-mantle-long-2026-12-30`)

Same endpoint and settings. A stateful task over 24 ledger files read one per turn (28 turns each): rows that are VOID or have qty <= 0 are invalid; a row that repeats an earlier valid row (same date, item, qty, price) is a duplicate; the model reports the exact total, invalid count and duplicate count. The answer is computed by the script (total 23395, invalid 27, duplicates 17) and the same data went to every arm. 6 loops per arm, no HTTP errors anywhere.

| Effort | Reasoning | Answers exactly right | Fields right (of 3), mean | Input tokens reported per loop, mean | Reasoning tokens per loop, mean |
| ------ | --------- | --------------------- | ------------------------- | ------------------------------------ | ------------------------------- |
| medium | left out  | 6 of 6                | 3.00                      | 50,616                               | 1,511                           |
| medium | sent back | 3 of 6                | 2.00                      | 53,331                               | 1,931                           |
| high   | left out  | 3 of 6                | 2.17                      | 51,726                               | 4,145                           |
| high   | sent back | 4 of 6                | 2.50                      | 57,033                               | 3,107                           |

Pooled over both efforts: 9 of 12 exactly right with reasoning left out, 7 of 12 with it sent back. The two efforts point in opposite directions, and the wrong answers are the same kinds in both arms (a duplicate count of 18, or a total a few hundred off), so the task has its own error rate. With 12 loops an arm, a 9-of-12 against 7-of-12 difference is not distinguishable from chance (Fisher exact test, two-sided, about 0.6; computed by hand, not by the script).

What this does and does not say:

- It gives **no evidence that replay improves a 28-turn session** on Daybreak Blue, and no evidence that it harms one. The result is inconclusive, not neutral: the sample is too small to see a difference of the size at stake.
- Replay costs more input tokens: about 5% more at medium and 10% more at high in these loops. I did not check whether the reported figure excludes cached tokens, so this is the reported number, not a bill.
- The medium-effort loss for replay (3 of 6 against 6 of 6) is the one result that looks like harm. It is likely noise, but it was not repeated with more loops.
- Sessions longer than 28 turns, other task shapes, and other models were not tried.

## Not tested

- Another model's reasoning item sent to Daybreak Blue, and the reverse: the key is denied `bedrock-mantle:CreateInference` for other Mantle models (IAM `access_denied`), so this was not run.
- Anything on `bedrock-runtime`, which AWS recommends for new applications; this ran on `bedrock-mantle` only.
- Reasoning summaries (`summary: "auto"` was sent; the loops did not check them).
- Sessions longer than the 28 turns of the long run above, and tasks where a plan only the model's reasoning holds has to carry over many turns.

Response fields seen on Mantle: background, billing, completed_at, created_at, error, frequency_penalty, id, incomplete_details, instructions, max_output_tokens, max_tool_calls, metadata, model, moderation, object, output, parallel_tool_calls, presence_penalty, previous_response_id, prompt_cache_key, prompt_cache_retention, reasoning, safety_identifier, service_tier, status, store, temperature, text, tool_choice, tools, top_logprobs, top_p, truncation, usage, user.
