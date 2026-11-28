/**
 * Level spellings, with no other imports. The GUI reads these while the rest
 * of the policy module is still loading, so they live here.
 */

/**
 * Who decides what the rules leave open: you every time, you unless a rule
 * covers it, the agent, or a reviewer model (Automatic is about review). A
 * fifth, `delegate`, is for Questions only: the agent makes every decision for
 * you. That is decision making, not review, so it is not Automatic.
 *
 * `idgaf` is about accepting risk: Permissive, and the person's deny, ask and
 * floor rules are not read for the area. Safety checks are separate: each
 * follows its own switch at every level, so what the switches show is what
 * happens. The IDGAF preset sets this level and turns the switches off. It is a
 * level of the areas that guard calls (Context use, Tool use, File edits, Web)
 * and not of Plan edits or Questions, which are about who makes a decision.
 */
export type PolicyLevel =
  "manual" | "cautious" | "permissive" | "automatic" | "idgaf" | "delegate";

/**
 * In the order a list shows them: you decide, you decide unless a rule covers
 * it, the agent decides, a reviewer decides, and (Questions only) the agent
 * decides everything. Automatic is not further along the same road as
 * Permissive: it is review, a different decider, so it has the same rank as
 * Permissive and neither counts as loosening the other (levelRank).
 */
export const POLICY_LEVELS: readonly PolicyLevel[] = [
  "manual",
  "cautious",
  "permissive",
  "automatic",
  "idgaf",
  "delegate",
];

const LEVEL_RANK: Readonly<Record<PolicyLevel, number>> = {
  manual: 0,
  cautious: 1,
  permissive: 2,
  automatic: 2,
  idgaf: 3,
  // Questions only: the agent decides everything, so the fewest reach you
  delegate: 3,
};

/**
 * How little a level asks of the person, for "is this change looser?". Equal
 * for Permissive and Automatic: moving between them hands decisions to a
 * different decider, it does not let more through. -1 for text that is not a level.
 */
export function levelRank(level: string | undefined): number {
  if (level === undefined) return -1;
  // A retired spelling ranks as the level it is read as
  const word = Object.hasOwn(DEPRECATED_LEVEL_ALIASES, level)
    ? DEPRECATED_LEVEL_ALIASES[level]
    : level;
  return Object.hasOwn(LEVEL_RANK, word) ? LEVEL_RANK[word as PolicyLevel] : -1;
}

/**
 * Spellings that are read as a level and never written. 2.14.x called the top
 * level `yolo`.
 */
export const DEPRECATED_LEVEL_ALIASES: Readonly<Record<string, PolicyLevel>> = {
  yolo: "idgaf",
};

/** A level from stored or typed text: any case; `yolo` is read as `idgaf`. */
export function parsePolicyLevel(value: unknown): PolicyLevel | undefined {
  if (typeof value !== "string") return undefined;
  const word = value.trim().toLowerCase();
  const level = DEPRECATED_LEVEL_ALIASES[word] ?? word;
  return POLICY_LEVELS.includes(level as PolicyLevel)
    ? (level as PolicyLevel)
    : undefined;
}

/** True when the text names the top level (`idgaf` or `yolo`, any case). */
export function isTopLevel(value: unknown): boolean {
  return parsePolicyLevel(value) === "idgaf";
}

/** Permissive or looser: the level itself lets an unruled call through. */
export function isOpenLevel(level: string | undefined): boolean {
  return level === "permissive" || level === "idgaf";
}

/**
 * What a switched-on check would have done with a call: asked about it or
 * refused it, and why. One sentence for a decision's reason and a heads-up.
 */
export function wouldHaveSentence(lower: {
  policy: string;
  reason?: string;
}): string {
  const was = lower.policy === "disabled" ? "refused" : "asked";
  return `This call would have been ${was}${lower.reason ? `: ${lower.reason}` : "."}`;
}

/** True when the text spells a level the way 2.14.x did (`yolo`, any case). */
export function isDeprecatedLevelSpelling(value: unknown): boolean {
  return (
    typeof value === "string" &&
    Object.hasOwn(DEPRECATED_LEVEL_ALIASES, value.trim().toLowerCase())
  );
}

/**
 * Text written by 2.14.x (an audit reason, a saved notice) with the old name
 * of the top level replaced, for display. The stored text is not changed.
 */
export function modernizeLevelText(text: string): string {
  return text.replace(/\bYOLO\b/g, "IDGAF").replace(/\byolo\b/g, "idgaf");
}
