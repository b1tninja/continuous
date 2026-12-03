/**
 * What the environment turns on for a loop started from a plan.
 */

/**
 * Off unless CONTINUOUS_LOOP_FALLBACK_CHECK names a command: a loop started
 * from a plan then holds its check-less items to it.
 */
export function envFallbackCheck(
  env: NodeJS.ProcessEnv = process.env,
): string | undefined {
  return env.CONTINUOUS_LOOP_FALLBACK_CHECK?.trim() || undefined;
}

/**
 * Off unless CONTINUOUS_LOOP_CLEAN_STATE is 1 or true: a loop started from a
 * plan then notes the files each finished item left uncommitted.
 */
export function envCleanState(env: NodeJS.ProcessEnv = process.env): boolean {
  const value = env.CONTINUOUS_LOOP_CLEAN_STATE?.trim().toLowerCase();
  return value === "1" || value === "true";
}
