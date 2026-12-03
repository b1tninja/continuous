import * as fs from "node:fs";
import * as path from "node:path";
import * as YAML from "yaml";
import { writeFileAtomicSync } from "../../util/atomicWrite.js";
import {
  BUILTIN_RULES,
  DEFAULT_POLICY_LEVELS,
  normalizePolicy,
  isTopLevel,
  levelsOfArea,
  parseWebLevel,
  parsePolicyLevel,
  POLICY_AREAS,
  POLICY_PRESETS,
  type BuiltinRuleId,
  type PolicyArea,
  type PolicyLevels,
  type PolicyPresetName,
  type PolicySettings,
  type QuestionDelivery,
} from "./policy.js";
import { validateRuleText } from "./ruleAnalysis.js";
import { builtinForDegree } from "./safetyDegrees.js";
import { parseTimerSettings, type TimerSettings } from "./decisionTimer.js";
import { storedWebLevel } from "./webPolicy.js";

/**
 * The one settings file the IDE and the CLI both read: permissions.yaml in the
 * global directory (plans/policy-areas.md, "Settings"). It shares the file
 * with the CLI's own `allow`, `ask` and `exclude` lists, which this module
 * never touches.
 *
 * IDGAF is a level and is saved like any other, on Context use, Tool use,
 * File edits and Web. A saved `yolo` (which 2.14.x wrote for it) is read as
 * `idgaf`. On Plan edits a saved `idgaf` is read as Permissive and on
 * Questions as Delegate, and that is what is written back.
 */
export interface PolicyFileSettings extends PolicySettings {
  /** Deny rules that bind at every level below IDGAF, where they are not read. */
  floor?: string[];
  /** MCP servers whose read-only hints the person trusts, by display name. */
  mcpServers?: Record<string, "trusted">;
  /**
   * MCP tools the person lets Plan mode use, whatever the server claims:
   * "server/tool", "server/*" or "server" (plans/research/tr-owner-decisions.md, 1).
   */
  planMcpTools?: string[];
  /**
   * MCP tools that unattended runs (headless `cn -p` and `cn serve`, Loop
   * workers, background agents) may use: "server/tool", "server/*" or
   * "server" (`background.mcpTools`; TR1, TR25). None by default.
   */
  backgroundMcpTools?: string[];
  /** Offer the terminal in Plan mode (the CLI; it still asks). Default false. */
  planAllowTerminal?: boolean;
  /** The person's custom set of levels and the preset it started from (`levels.custom`). */
  custom?: StoredCustomSet;
  /**
   * The decision timer: a window in seconds per level (`levels.timer`), the
   * time a decision is held as a proposal before it takes effect
   * (decisionTimer.ts). Absent is off. Stored inside `levels`, as the custom
   * set is, so an older build ignores it instead of reading the file as broken.
   */
  timer?: TimerSettings;
  /**
   * A heads-up on a call the policy allows (`levels.headsUp`): a window per
   * level, 5 or 10 s, during which the call is held and can be denied. Separate
   * from `timer`, which governs asks. Absent is none.
   */
  headsUp?: TimerSettings;
  /**
   * Skip the editor dialog that asks before a permission change is saved.
   * Absent or off: the dialog appears. On: that dialog is skipped. It does
   * not change an ask or a refusal before a command runs.
   */
  skipPermissionConfirm?: boolean;
}

/**
 * A custom set of the five levels, kept so it can be recalled after a preset
 * is chosen, and the preset it was made from, so the chip can say "Custom
 * (from Careful)". Provenance only: nothing reads it to decide a call.
 *
 * Stored at `levels.custom`, not at a new top-level key: every CLI and IDE
 * that reads permissions.yaml accepts `levels` and reads only the five area
 * names inside it, so an older build ignores this entry instead of treating
 * the whole file as broken (an unknown top-level key does that; see the CLI's
 * permissionsYamlProblem).
 */
export interface StoredCustomSet {
  /** The preset the set was made from; absent when it was made from another custom set */
  from?: PolicyPresetName;
  levels: PolicyLevels;
}

/** Where the custom set lives in the file. */
export const CUSTOM_SET_PATH = ["levels", "custom"] as const;

/** Where the decision timer lives in the file. */
export const TIMER_PATH = ["levels", "timer"] as const;

/** Where the heads-up windows live in the file. */
export const HEADS_UP_PATH = ["levels", "headsUp"] as const;

export interface PolicyFileRead {
  settings: PolicyFileSettings;
  /** One line per value that could not be used or was changed on read. */
  notices: string[];
}

/** The keys of the file this module owns. The rest belongs to the CLI. */
export const POLICY_FILE_KEYS = [
  "levels",
  "plan",
  "questions",
  "builtin",
  "floor",
  "mcpServers",
  "sandbox",
  "background",
  "safetyChecks",
  "skipPermissionConfirm",
] as const;

const BUILTIN_IDS = new Set<string>(BUILTIN_RULES.map((r) => r.id));

function asBool(value: unknown): boolean | undefined {
  if (value === true || value === "on") return true;
  if (value === false || value === "off") return false;
  return undefined;
}

/** Settings from the file's text. A missing or unreadable file is the defaults. */
export function parsePolicyFile(text: string | undefined): PolicyFileRead {
  const notices: string[] = [];
  let raw: Record<string, any> = {};
  if (text?.trim()) {
    try {
      const parsed = YAML.parse(text);
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        raw = parsed;
      } else {
        notices.push("permissions.yaml is not a mapping, so it was ignored.");
      }
    } catch (e) {
      notices.push(
        `permissions.yaml could not be read (${e instanceof Error ? e.message : String(e)}), so the defaults apply.`,
      );
    }
  }

  // `yolo` is the old spelling of `idgaf`. Plan edits reads either as
  // Permissive and Questions as Delegate (normalizeLevels); the switches in the
  // file say what is checked
  const levelsIn: Record<string, unknown> = { ...(raw.levels ?? {}) };
  // Web (WB45): absent follows Tool use; an unknown value does too
  if (levelsIn.web !== undefined) {
    const web = storedWebLevel(levelsIn.web);
    if (web.level) levelsIn.web = web.level;
    else {
      delete levelsIn.web;
      if (web.notice) notices.push(web.notice);
    }
  }

  const { policy, problems } = normalizePolicy({
    levels: levelsIn,
    maxNewPlanItems: raw.plan?.maxNewItems,
    questions: {
      delivery: raw.questions?.delivery,
      youDecide: raw.questions?.youDecide,
      agentDecides: raw.questions?.agentDecides,
    },
  });
  notices.push(...problems.map((p) => `permissions.yaml: ${p}`));

  const settings: PolicyFileSettings = { ...policy };
  // `safetyChecks` was one switch for all of them. It is now the individual
  // checks under `builtin:`, which a preset sets: `off` reads as every check
  // off (a check named under `builtin:` keeps its own value), `on` is the
  // default and says nothing. The line is removed the next time the file is
  // written.
  const legacySafety = asBool(raw.safetyChecks);
  if (raw.safetyChecks !== undefined) {
    if (legacySafety === undefined) {
      notices.push("safetyChecks: use on or off.");
    } else if (legacySafety === false) {
      settings.builtin = builtinForDegree("none");
    }
  }
  const skipPermissionConfirm = asBool(raw.skipPermissionConfirm);
  if (raw.skipPermissionConfirm !== undefined) {
    if (skipPermissionConfirm === undefined) {
      notices.push("skipPermissionConfirm: use on or off.");
    } else {
      settings.skipPermissionConfirm = skipPermissionConfirm;
    }
  }
  if (raw.builtin && typeof raw.builtin === "object") {
    const builtin: Partial<Record<BuiltinRuleId, boolean>> = {};
    for (const [id, value] of Object.entries(raw.builtin)) {
      const on = asBool(value);
      if (!BUILTIN_IDS.has(id)) {
        notices.push(`builtin.${id}: there is no built-in rule with that id.`);
      } else if (on === undefined) {
        notices.push(`builtin.${id}: use on or off.`);
      } else {
        builtin[id as BuiltinRuleId] = on;
      }
    }
    settings.builtin = { ...settings.builtin, ...builtin };
  }
  if (Array.isArray(raw.floor)) {
    settings.floor = raw.floor.filter((r: unknown) => typeof r === "string");
  }
  if (raw.mcpServers && typeof raw.mcpServers === "object") {
    const servers: Record<string, "trusted"> = {};
    for (const [name, value] of Object.entries(raw.mcpServers)) {
      if (value === "trusted") servers[name] = "trusted";
    }
    settings.mcpServers = servers;
  }
  if (Array.isArray(raw.plan?.mcpTools)) {
    settings.planMcpTools = raw.plan.mcpTools.filter(
      (t: unknown): t is string => typeof t === "string" && t.length > 0,
    );
  }
  if (Array.isArray(raw.background?.mcpTools)) {
    settings.backgroundMcpTools = raw.background.mcpTools.filter(
      (t: unknown): t is string => typeof t === "string" && t.length > 0,
    );
  }
  const allowTerminal = asBool(raw.plan?.allowTerminal);
  if (allowTerminal !== undefined) settings.planAllowTerminal = allowTerminal;
  const rawCustom = raw.levels?.custom;
  if (rawCustom !== undefined) {
    const custom = readCustomSet(rawCustom, notices);
    if (custom) settings.custom = custom;
    else {
      notices.push(
        "levels.custom: not a complete set of five levels, so it is not offered.",
      );
    }
  }
  const rawTimer = raw.levels?.timer;
  if (rawTimer !== undefined) {
    const timer = parseTimerSettings(rawTimer);
    if (Object.keys(timer).length > 0) settings.timer = timer;
    else if (JSON.stringify(rawTimer) !== "{}") {
      notices.push(
        "levels.timer: no level has a window of 5, 10, 15 or 30 seconds, so there is no timer.",
      );
    }
  }
  const rawHeadsUp = raw.levels?.headsUp;
  if (rawHeadsUp !== undefined) {
    const headsUp = parseTimerSettings(rawHeadsUp, "headsUp");
    if (Object.keys(headsUp).length > 0) settings.headsUp = headsUp;
    else if (JSON.stringify(rawHeadsUp) !== "{}") {
      notices.push(
        "levels.headsUp: no level has a window of 5 or 10 seconds, so allowed calls are not held.",
      );
    }
  }
  return { settings, notices };
}

/**
 * A stored custom set, or undefined when it is not one (missing area, a level
 * its area does not offer, unknown preset). Plan edits and Questions have no
 * IDGAF, so an `idgaf` (or the old alias) there is read as Permissive and as
 * Delegate, as `normalizeLevels` reads it; `notices` hears of it.
 */
export function readCustomSet(
  value: unknown,
  notices?: string[],
): StoredCustomSet | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return undefined;
  }
  const { from, levels } = value as { from?: unknown; levels?: unknown };
  if (!levels || typeof levels !== "object" || Array.isArray(levels)) {
    return undefined;
  }
  const out: Partial<PolicyLevels> = {};
  for (const area of POLICY_AREAS) {
    const given = (levels as Record<string, unknown>)[area];
    let level = parsePolicyLevel(given);
    if (isTopLevel(given) && (area === "plan" || area === "questions")) {
      level = area === "plan" ? "permissive" : "delegate";
      notices?.push(
        `levels.custom.${area}: "idgaf" is not a ${area === "plan" ? "Plan edits" : "Questions"} level, so it is read as ${area === "plan" ? "Permissive" : "Delegate"}.`,
      );
    }
    if (!level || !levelsOfArea(area).includes(level)) return undefined;
    out[area] = level;
  }
  if (from !== undefined && !isStorablePreset(from)) return undefined;
  return {
    ...(from === undefined ? {} : { from }),
    levels: out as PolicyLevels,
  };
}

function isStorablePreset(value: unknown): value is PolicyPresetName {
  return (
    typeof value === "string" &&
    Object.prototype.hasOwnProperty.call(POLICY_PRESETS, value)
  );
}

/** What `save` is given: the parts of the settings a person can change. */
export interface PolicyFileUpdate {
  levels?: PolicyLevels;
  /**
   * Remove `levels.web` when `levels` gives no Web level, so Web follows Tool
   * use again. For a sender whose transport drops an undefined `web` (the
   * panel, applying a preset); without it, a `web` left out keeps the file's.
   */
  webFollowsTools?: boolean;
  maxNewPlanItems?: number;
  questions?: {
    delivery?: QuestionDelivery;
    youDecide?: string[];
    agentDecides?: string[];
  };
  builtin?: Partial<Record<BuiltinRuleId, boolean>>;
  /**
   * Skip the editor dialog before a permission change is saved. Absent
   * leaves the line. `null` removes it (the dialog appears again).
   */
  skipPermissionConfirm?: boolean | null;
  /** The whole `floor:` list as it should be; each entry a valid rule */
  floor?: string[];
  /** The servers whose read-only hints are trusted; every other entry is removed */
  trustedMcpServers?: string[];
  /** The whole `plan.mcpTools` list: "server/tool", "server/*" or "server" */
  planMcpTools?: string[];
  /** `plan.allowTerminal` */
  planAllowTerminal?: boolean;
  /** `levels.custom`: the set to keep for recall; null removes it, absent keeps what the file has */
  custom?: StoredCustomSet | null;
  /** `levels.timer`: a window per level; null or an empty object removes it, absent keeps what the file has */
  timer?: TimerSettings | null;
  /** `levels.headsUp`: a window per level; null or an empty object removes it, absent keeps what the file has */
  headsUp?: TimerSettings | null;
}

/** Why an update cannot be written, or undefined. Nothing is written when it cannot. */
export function policyUpdateProblem(
  update: PolicyFileUpdate,
): string | undefined {
  for (const rule of update.floor ?? []) {
    const why = validateRuleText(rule, "deny");
    if (why) return `floor: ${JSON.stringify(rule)}: ${why}`;
  }
  for (const name of update.trustedMcpServers ?? []) {
    if (typeof name !== "string" || !name.trim() || hasControl(name)) {
      return `mcpServers: ${JSON.stringify(name)} is not a server name.`;
    }
  }
  for (const entry of update.planMcpTools ?? []) {
    if (!isPlanMcpTool(entry)) {
      return `plan.mcpTools: ${JSON.stringify(entry)}: write server/tool, server/* or server.`;
    }
  }
  if (update.custom && !readCustomSet(update.custom)) {
    return "levels.custom: a custom set needs all five levels, each one a level its area offers, and a preset name in from.";
  }
  if (update.timer) {
    const given = Object.keys(update.timer);
    const kept = Object.keys(parseTimerSettings(update.timer));
    const bad = given.filter((k) => !kept.includes(k));
    if (bad.length > 0) {
      return `levels.timer: ${bad.join(", ")} cannot be set. Use manual, cautious, permissive, automatic, idgaf or delegate, with 5, 10, 15 or 30 seconds.`;
    }
  }
  if (update.headsUp) {
    const given = Object.keys(update.headsUp);
    const kept = Object.keys(parseTimerSettings(update.headsUp, "headsUp"));
    const bad = given.filter((k) => !kept.includes(k));
    if (bad.length > 0) {
      return `levels.headsUp: ${bad.join(", ")} cannot be set. Use manual, cautious, permissive, automatic, idgaf or delegate, with 5 or 10 seconds.`;
    }
  }
  return undefined;
}

const hasControl = (text: string) =>
  [...text].some((c) => c.charCodeAt(0) < 32 || c.charCodeAt(0) === 127);

/** "server", "server/*" or "server/tool": one slash at most, no empty part, no control characters. */
function isPlanMcpTool(entry: unknown): boolean {
  if (typeof entry !== "string" || entry !== entry.trim() || !entry) {
    return false;
  }
  if (hasControl(entry)) return false;
  const parts = entry.split("/");
  return parts.length <= 2 && parts.every((p) => p.length > 0);
}

/**
 * Make the list at `at` hold exactly `list`, editing the existing sequence in
 * place: kept entries keep their comments and place, removed ones go, new
 * ones are added at the end. An empty list removes the key.
 */
function setStringList(
  doc: YAML.Document,
  at: (string | number)[],
  list: readonly string[],
): void {
  const wanted = list.map((v) => v.trim()).filter(Boolean);
  if (wanted.length === 0) {
    if (doc.hasIn(at)) doc.deleteIn(at);
    return;
  }
  const node = doc.getIn(at, true);
  if (!YAML.isSeq(node)) {
    doc.setIn(at, wanted);
    return;
  }
  const valueOf = (item: unknown) =>
    String(YAML.isScalar(item) ? item.value : item).trim();
  const kept = node.items.filter((item) => wanted.includes(valueOf(item)));
  // An empty `[]` written in flow style reads better one entry per line
  if (kept.length === 0) node.flow = false;
  node.items = kept;
  const present = new Set(node.items.map(valueOf));
  for (const value of wanted) {
    if (!present.has(value)) {
      node.items.push(doc.createNode(value));
      present.add(value);
    }
  }
}

/** Remove an empty mapping left behind at `key`. */
function dropEmptyMap(doc: YAML.Document, key: string): void {
  const node = doc.get(key, true);
  if (YAML.isMap(node) && node.items.length === 0) doc.delete(key);
}

/** The levels of an update, always in their current spelling. */
function writeLevels(
  doc: YAML.Document,
  levels: NonNullable<PolicyFileUpdate["levels"]>,
): void {
  for (const area of POLICY_AREAS as readonly PolicyArea[]) {
    // Always the current spelling (`yolo` is never written), and never a level
    // the area does not offer
    const raw = levels[area];
    let level: unknown = parsePolicyLevel(raw) ?? raw;
    if (area === "questions" && isTopLevel(raw)) level = "delegate";
    if (area === "plan" && isTopLevel(raw)) level = "permissive";
    doc.setIn(["levels", area], level);
  }
  // Web: written when given; given as undefined it follows Tool use again;
  // left out, the file keeps what it has.
  if (!Object.hasOwn(levels, "web")) return;
  const web = levels.web;
  if (web === undefined) {
    if (doc.hasIn(["levels", "web"])) doc.deleteIn(["levels", "web"]);
  } else {
    doc.setIn(["levels", "web"], parseWebLevel(web) ?? web);
  }
}

/**
 * The file's text with the update applied, keeping every other key and
 * comment. `yolo` is written as `idgaf`, and an `idgaf` on Plan edits or
 * Questions as the level that area reads it as.
 */
export function applyPolicyUpdate(
  text: string | undefined,
  update: PolicyFileUpdate,
): string {
  const doc = YAML.parseDocument(text?.trim() ? text : "{}");
  if (!YAML.isMap(doc.contents)) doc.contents = doc.createNode({}) as any;

  if (update.levels) writeLevels(doc, update.levels);
  if (update.webFollowsTools && update.levels?.web === undefined) {
    if (doc.hasIn(["levels", "web"])) doc.deleteIn(["levels", "web"]);
  }
  if (update.maxNewPlanItems !== undefined) {
    doc.setIn(["plan", "maxNewItems"], update.maxNewPlanItems);
  }
  if (update.questions?.delivery) {
    doc.setIn(["questions", "delivery"], update.questions.delivery);
  }
  if (update.questions?.youDecide) {
    doc.setIn(["questions", "youDecide"], update.questions.youDecide);
  }
  if (update.questions?.agentDecides) {
    doc.setIn(["questions", "agentDecides"], update.questions.agentDecides);
  }
  // The old single switch is replaced by the checks themselves
  if (update.builtin) doc.delete("safetyChecks");
  if (update.skipPermissionConfirm === null) {
    doc.delete("skipPermissionConfirm");
  } else if (update.skipPermissionConfirm !== undefined) {
    doc.set(
      "skipPermissionConfirm",
      update.skipPermissionConfirm ? "on" : "off",
    );
  }
  if (update.builtin) {
    for (const [id, on] of Object.entries(update.builtin)) {
      if (!BUILTIN_IDS.has(id)) continue;
      // Stored as a switch by id, and only when off: absent means on
      if (on === false) doc.setIn(["builtin", id], "off");
      else doc.deleteIn(["builtin", id]);
    }
    const builtin = doc.get("builtin") as YAML.YAMLMap | undefined;
    if (builtin && builtin.items.length === 0) doc.delete("builtin");
  }
  if (update.floor) setStringList(doc, ["floor"], update.floor);
  if (update.planMcpTools) {
    setStringList(doc, ["plan", "mcpTools"], update.planMcpTools);
    dropEmptyMap(doc, "plan");
  }
  if (update.planAllowTerminal !== undefined) {
    if (update.planAllowTerminal) doc.setIn(["plan", "allowTerminal"], true);
    else if (doc.hasIn(["plan", "allowTerminal"])) {
      doc.deleteIn(["plan", "allowTerminal"]);
      dropEmptyMap(doc, "plan");
    }
  }
  if (update.custom === null) {
    if (doc.hasIn([...CUSTOM_SET_PATH])) doc.deleteIn([...CUSTOM_SET_PATH]);
    dropEmptyMap(doc, "levels");
  } else if (update.custom) {
    const custom = readCustomSet(update.custom);
    if (custom) {
      doc.setIn(
        [...CUSTOM_SET_PATH],
        doc.createNode({
          ...(custom.from ? { from: custom.from } : {}),
          levels: { ...custom.levels },
        }),
      );
    }
  }
  if (
    update.timer === null ||
    (update.timer && Object.keys(update.timer).length === 0)
  ) {
    if (doc.hasIn([...TIMER_PATH])) doc.deleteIn([...TIMER_PATH]);
    dropEmptyMap(doc, "levels");
  } else if (update.timer) {
    doc.setIn(
      [...TIMER_PATH],
      doc.createNode({ ...parseTimerSettings(update.timer) }),
    );
  }
  if (
    update.headsUp === null ||
    (update.headsUp && Object.keys(update.headsUp).length === 0)
  ) {
    if (doc.hasIn([...HEADS_UP_PATH])) doc.deleteIn([...HEADS_UP_PATH]);
    dropEmptyMap(doc, "levels");
  } else if (update.headsUp) {
    doc.setIn(
      [...HEADS_UP_PATH],
      doc.createNode({
        ...parseTimerSettings(update.headsUp, "headsUp"),
      }),
    );
  }
  if (update.trustedMcpServers) {
    const wanted = new Set(update.trustedMcpServers.map((n) => n.trim()));
    const servers = doc.get("mcpServers", true);
    if (YAML.isMap(servers)) {
      servers.items = servers.items.filter((pair) => {
        const name = String(
          YAML.isScalar(pair.key) ? pair.key.value : pair.key,
        );
        const value = YAML.isScalar(pair.value) ? pair.value.value : pair.value;
        return value !== "trusted" || wanted.has(name);
      });
    }
    for (const name of wanted) {
      if (doc.getIn(["mcpServers", name]) !== "trusted") {
        doc.setIn(["mcpServers", name], "trusted");
      }
    }
    dropEmptyMap(doc, "mcpServers");
  }
  return String(doc);
}

export function readPolicyFile(file: string): PolicyFileRead {
  try {
    return parsePolicyFile(fs.readFileSync(file, "utf-8"));
  } catch (e: any) {
    if (e?.code === "ENOENT") return parsePolicyFile(undefined);
    return {
      settings: parsePolicyFile(undefined).settings,
      notices: [`permissions.yaml could not be read: ${e?.message ?? e}`],
    };
  }
}

export function writePolicyFile(file: string, update: PolicyFileUpdate): void {
  const problem = policyUpdateProblem(update);
  if (problem) throw new Error(`Not saved: ${problem}`);
  let existing: string | undefined;
  try {
    existing = fs.readFileSync(file, "utf-8");
  } catch (e: any) {
    if (e?.code !== "ENOENT") throw e;
  }
  fs.mkdirSync(path.dirname(file), { recursive: true });
  // Temp file and rename: a kill during the write cannot leave half a
  // permissions.yaml, which would read as "no rules".
  writeFileAtomicSync(file, applyPolicyUpdate(existing, update));
}
