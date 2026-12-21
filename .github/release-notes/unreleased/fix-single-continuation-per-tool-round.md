## Fixes

- A reply with parallel tool calls now sends one request to the model, not one for each call that finished. A call's result can be written long after the call ended (an edit waits for the editor), and the answer of every call that found all calls finished sent the next request, so two or three requests streamed into the same chat. That showed as "This tool call arrived without a tool name", "arguments arrived incomplete" errors, a call stuck on "...", and a chat waiting for minutes on "Sending the tool results to the model". The first answer now writes every call's result, then sends the one request.
- A tool call that ends late (a command that runs for a minute) in a reply that is split into several messages is answered, wherever it sits in the reply. Before, its result was dropped and the agent waited for ever.
- Ending the turn after an edit no longer cuts the reply of the next request ("The reply ended early because streaming was already off", with a call left on "...").
