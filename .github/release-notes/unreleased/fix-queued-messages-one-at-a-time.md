## Behaviour changes

- Messages queued while the agent works are now sent one at a time: the end of a turn sends the first, and the next goes when that turn ends. Before, they were all merged into one message. "Send now" on chosen messages still sends those together.
