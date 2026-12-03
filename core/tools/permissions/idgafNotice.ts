import {
  POLICY_AREA_LABELS,
  POLICY_AREAS,
  type BuiltinRuleId,
  type PolicyArea,
  type PolicyLevels,
} from "./policy";
import { noChecksOn } from "./safetyDegrees";

/**
 * The words a session says when IDGAF is in force (plans/decisions-2026-11-15.md,
 * D-001, D-002 and B21), shared by the IDE and `cn` so the two say the same
 * thing. They are notices only: nothing here asks or refuses.
 *
 * Two facts are told apart, because they are set apart. IDGAF is a level: in
 * an area at IDGAF the person's deny, ask and floor rules are not read. The
 * safety checks are switches: each one that is on applies at every level. The
 * IDGAF preset sets both, the level and every switch off.
 */

/** The areas that offer the IDGAF level besides Web. */
const RULE_AREAS: readonly PolicyArea[] = ["context", "tools", "edits"];

type Switches = Partial<Record<BuiltinRuleId, boolean>> | undefined;

/** The areas at the IDGAF level, in the order of POLICY_AREAS. Web is told apart (`webAtIdgaf`). */
export function idgafLevelAreas(levels: Partial<PolicyLevels>): PolicyArea[] {
  return POLICY_AREAS.filter((a) => levels[a] === "idgaf");
}

/** Whether the Web area is at the IDGAF level. */
export function webAtIdgaf(levels: Partial<PolicyLevels>): boolean {
  return levels.web === "idgaf";
}

/**
 * The areas where nothing the person wrote stops a tool call, for the mark a
 * session keeps: every area while no safety check is on (their rules are a
 * check too), otherwise the areas at the IDGAF level.
 */
export function idgafAreasOf(
  levels: Partial<PolicyLevels>,
  builtin: Switches,
): PolicyArea[] {
  return noChecksOn(builtin) ? [...POLICY_AREAS] : idgafLevelAreas(levels);
}

/**
 * What a session marks as having run at IDGAF (`session.idgafAreas`):
 * `idgafAreasOf`, and "web" when Web is at the IDGAF level, which it can be
 * with no other area there (Web follows its own level).
 */
export function idgafMarkOf(
  levels: Partial<PolicyLevels>,
  builtin: Switches,
): string[] {
  const areas: string[] = idgafAreasOf(levels, builtin);
  return webAtIdgaf(levels) ? [...areas, "web"] : areas;
}

/** With IDGAF on and no check on: rules, locked rules and protected files stop nothing. */
export const IDGAF_RULES_SENTENCE =
  "no safety check is on, so rules, protected files and locks stop nothing. Tools you switched off stay off. Turn a check back on in Settings.";

/** With IDGAF on and a check on: only the person's rules are out. */
export const IDGAF_CHECKS_ON_SENTENCE =
  "your deny, ask and floor rules are not read there. Every safety check that is on still applies, and tools you switched off stay off.";

/**
 * The one line a session starts with, said once, or undefined when there is
 * nothing to say: no area is at IDGAF and a safety check is on. `source` is
 * what turned it on ("--auto", "--policy idgaf") when that is known.
 */
export function idgafStartLine(args: {
  levels: Partial<PolicyLevels>;
  builtin: Switches;
  source?: string;
}): string | undefined {
  const areas = idgafLevelAreas(args.levels);
  const web = webAtIdgaf(args.levels);
  const noChecks = noChecksOn(args.builtin);
  const by = args.source ? ` (${args.source})` : "";
  if (areas.length === 0 && !web) {
    return noChecks
      ? `No safety check is on${by}: rules, protected files and locks stop nothing. Tools you switched off stay off. Turn a check back on in Settings.`
      : undefined;
  }
  const everywhere = RULE_AREAS.every((a) => areas.includes(a));
  const names = [
    ...areas.map((a) => POLICY_AREA_LABELS[a]),
    ...(web ? ["Web"] : []),
  ];
  const which = everywhere
    ? "IDGAF is on"
    : `IDGAF is on for ${names.join(", ")}`;
  return `${which}${by}: ${noChecks ? IDGAF_RULES_SENTENCE : IDGAF_CHECKS_ON_SENTENCE}`;
}
