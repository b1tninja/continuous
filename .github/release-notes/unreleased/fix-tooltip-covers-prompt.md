## Fixes

- Tooltips no longer sit on top of the prompt you are typing. Tooltips on the input toolbar (model, send, attach, reasoning, mode and the other buttons beside the prompt) now open below the button instead of over the editor, and wait about 0.6 seconds instead of 0.2 so a mouse resting nearby does not trigger them. Any tooltip closes as soon as you type, press Escape, scroll or click, and tooltips never intercept the mouse.
- The Toolbox and configuration-error tooltips now use the 0.7 second delay they were always meant to have; it was previously ignored.
