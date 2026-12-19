## New

- The terminal agent's spinner row now says what the turn is doing. While tools run it names the one that has run longest, with its file or the command's first word, how many more run beside it, and a timer from that tool's own start. While the model thinks or writes it shows that step's time and how many characters have arrived, and after 15 seconds with no data it adds a hint that the server may be stalled. The row stays on one line and redraws at most once a second.

## Behaviour changes

- A prompt that waits for your approval no longer counts as agent time in the terminal agent. The spinner row reads "Waiting for your approval" with the tool's name and your wait on its own, and the turn timer stops until you answer.
