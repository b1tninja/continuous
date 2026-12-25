## Fixes

- Bedrock cost estimates follow the model ID that was sent, not the one in your config. A Claude 4.5 or later model written without a prefix, sent in-region, through `crossRegionInference` or through bedrock-mantle, was estimated 10% low. A request sent to a `global.` profile by `crossRegionInference: global` is priced at the global rate.
- OpenAI's Daybreak Blue GPT-5.6 Sol is priced 10% lower on a `global.` profile.

## Behaviour changes

- A saved request from before the sent ID was recorded, for a Bedrock model ID with no prefix, is priced without the 10% regional premium when it is priced again, and the cost breakdown says the endpoint was not recorded.
