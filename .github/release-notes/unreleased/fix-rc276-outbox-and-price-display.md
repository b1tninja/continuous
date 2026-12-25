## Fixes

- The shortcut that hides the chat no longer starts a new session when pressed while the view is still loading its config.
- Messages the chat has not been able to take yet no longer pile up in memory while indexing runs with the view closed.
- The extension log no longer advises running a command again for background messages the closed chat view did not take.
- Model settings and the provider setup list show the Bedrock price of the endpoint requests use, including the 10% regional premium, and the rate for a short prompt rather than the long-context one.
- Cost estimates for Bedrock with `crossRegionInference: auto` in a GovCloud region no longer add the regional premium that the requests themselves are not priced with.
