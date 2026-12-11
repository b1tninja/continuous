/**
 * The arguments a tool's wording (wouldLikeTo, isCurrently, hasAlready) is
 * rendered with. Mustache's sections test truthiness, so a flag the model
 * sent as the string "false" would read as set: create_new_file's
 * `{{#overwrite}}replace all of{{/overwrite}}` said "replace" for
 * `overwrite: "false"`. A "true" or "false" string becomes the boolean the
 * tool itself reads it as (getBooleanArg); every other value is unchanged.
 */
export function templateArgs(
  args: Record<string, unknown> | undefined,
): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(args ?? {})) {
    const flag = typeof value === "string" ? value.toLowerCase() : undefined;
    out[key] = flag === "true" ? true : flag === "false" ? false : value;
  }
  return out;
}
