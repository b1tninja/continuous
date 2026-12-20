## New

- The model picker has an Edit connection row that opens the current model's provider at its key and endpoint. When the provider rejects a key (an expired Bedrock API key, an invalid key, or a 401 or 403 response), the error dialog offers Edit connection instead of telling you to send the message again.
- Settings > Models > Connections now lists every model entry in config.yaml. Entries the setup form cannot edit (a `uses:` block, a missing catalog model or account, a provider the form has no page for) show why and have an Open in config.yaml button that opens the file at that line. Every connection row also has this button.

## Fixes

- Edit connection on an Amazon Bedrock connection now opens with the sign-in method the connection already uses (profile, API key or default credentials). Before, it opened on the API key field, hid the profile, and saving moved the connection off its profile.
- When config.yaml cannot be parsed, Connections now names the file and the line and opens it there. Saving from the setup flow reports the same error. Before, it said that the selected config was not a local YAML config.
- Connections now shows where a key comes from: the AWS_BEARER_TOKEN_BEDROCK environment variable, another environment variable, or nowhere. A replacement key is stored where the current one is read. Saving to ~/.continuous/.env is refused when secure storage holds a key under the same name, because the old key would still be used.
- On a Bedrock model with no API key set, the model settings now name AWS_BEARER_TOKEN_BEDROCK and the AWS credentials. Before, they said that no key is sent.
