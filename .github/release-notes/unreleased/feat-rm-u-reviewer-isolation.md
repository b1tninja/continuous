## Behaviour changes

- Auto mode's reviewer now asks the provider to cache its fixed instructions when the reviewer model supports it and the instructions are long enough for that model, so repeated reviews cost less. Nothing changes if you set caching for the reviewer model yourself, and the reviewer still sees only your messages and the earlier calls' names and arguments, never tool output.
