## New

- **Thinking Display** in Settings > User replaces the **Keep Thinking Expanded** switch with three choices: **Live, then fold** (the default, as before: the thinking streams open with its newest lines in view and folds to one line when the answer or a tool call starts), **Always folded**, and **Always expanded**. The setting is `ui.thinkingDisplay`; a saved `keepThinkingExpanded: true` still reads as **Always expanded**, and `cn` starts in `expanded` for that choice.

## Behaviour changes

- The folded line now shows the first words of the thinking after "Thought for 4.2s", and while the model thinks the open block is shorter (at most 20rem), so the answer is not pushed off the screen. A screen reader hears "Thought for 4.2s" once when the thinking ends, never the streaming text, and the "Thinking..." dots stop animating when reduced motion is on.

## Fixes

- Thinking from `<think>` tags in an earlier turn of a saved chat no longer opens and says "Thinking..." when the chat had no end time for it; only the reply being written now is live.
