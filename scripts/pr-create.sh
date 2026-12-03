#!/bin/sh
# Open a pull request against b1tninja/continuous. See scripts/pr-create.mjs.
exec node "$(dirname "$0")/pr-create.mjs" "$@"
