## New

- The activity line above the input shows how fast the reply is arriving while the model thinks, writes or writes a tool call: "Writing a reply, 1.6k characters, about 42 tok/s". The rate is tokens per second over the last three seconds. It says "about" when it is estimated from the characters received (four per token), which is the case for most providers, and is shown plainly only when the provider counts tokens while it streams. No rate is shown in the first second of output.
- When a reply goes quiet the rate falls and then disappears instead of staying at its last value, and after 15 seconds without data the line says "No data for 15 s" and keeps counting.
- `cn` shows the same rate and the same "no data for 15 s" on its status row while a reply streams, with the same units and wording.
- Settings, Models has a new "Usage and speed" group: for each model used since the editor started, the number of requests, failures and retries, tokens in (with the cached part) and out, the average and last output rate, the average and last time to the first token, and how fast a local server read the prompt. Autocomplete, edit and other one-shot requests are counted too; their token counts are estimates or read "unspecified". It is kept in memory only: nothing is written to disk, no prompt or reply is held, and it is empty again after a restart. A value the provider does not report reads "unspecified".
- The request details in the console show the input side of a finished request: the provider's prompt token count, cached tokens and the prompt read rate, each "unspecified" when the provider does not report it.

## Behaviour changes

- The silence hint on the activity line now reads "No data for 20 s" where it read "Nothing for 20 s".
- The console's "Tokens/s" figure is now "Output rate", in tok/s, and says "about" when it is an estimate.
