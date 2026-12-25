/**
 * The `environment` field of `GET /state` (plans/ROADMAP.md ENV31): which
 * machine and folder this server acts on, so a client that drives it can show
 * that beside the conversation.
 *
 * It is the session's own disclosure, the same object `continuous doctor env
 * --json` prints: the three texts the model is told and the field report.
 * The facts are read from those rendered texts and never from the raw
 * snapshot, because the renderer has already masked the home folder and the
 * account, withheld the never-send values and applied the detail level. A
 * client is told what the model is told and no more.
 *
 * Nothing is gathered here: the session's snapshot is the saved or cached
 * one, or, until the first request has gathered it, the one without git
 * (`gathered: false`). `GET /state` never waits for git or starts it.
 */
import type {
  Detail,
  FieldReportRow,
  Surface,
} from "core/util/environmentPrompt.js";

import {
  environmentDisclosureDecision,
  environmentReport,
  environmentSurface,
  sessionEnvironment,
  sessionEnvironmentGathered,
} from "../environmentContext.js";

export interface EnvironmentStateSnapshot {
  /** Which texts are in force and the setting that chose them. */
  disclosure: {
    mode: "renderer" | "legacy";
    /** `minimal`, `standard` or `full`; `off` when the mode is `legacy`. */
    level: string;
    source: string;
    /** A value of CONTINUOUS_ENV_DISCLOSURE that was not understood. */
    ignored?: string;
  };
  /**
   * Everything below is absent when the disclosure is off (`mode: legacy`):
   * nothing is gathered then, so there is nothing to report.
   */
  surface?: Surface;
  /** The level this session's texts were rendered at. */
  detail?: Detail;
  /**
   * False until the session's snapshot has been gathered (at the first
   * request): the git facts are missing from `firstMessageBlock` until then.
   */
  gathered?: boolean;
  /** The platform lines of the system message. */
  systemLine?: string;
  /** The shell sentence of the terminal tool. */
  toolSentence?: string;
  /** The block on the first user message: date, masked folder, git facts. */
  firstMessageBlock?: string;
  /** Every contract field: where it goes, its state, the setting that changes it. */
  fields?: FieldReportRow[];
  /** sha256 of the system line and the tool sentence. */
  hash?: string;
  /** sha256 of all three texts. */
  sessionHash?: string;
  /** How many never-send values were found and withheld. */
  withheld?: number;
}

export function getEnvironmentStateSnapshot(): EnvironmentStateSnapshot {
  const decision = environmentDisclosureDecision();
  const disclosure = {
    mode: decision.mode,
    level: decision.level,
    source: decision.source,
    ...(decision.ignored ? { ignored: decision.ignored } : {}),
  };
  if (decision.mode === "legacy") return { disclosure };
  const env = sessionEnvironment();
  const d = environmentReport(env);
  return {
    disclosure,
    surface: environmentSurface(),
    detail: env.detail,
    gathered: sessionEnvironmentGathered(),
    systemLine: d.systemLine,
    toolSentence: d.toolSentence,
    firstMessageBlock: d.firstMessageBlock,
    fields: d.fieldReport,
    hash: d.hash,
    sessionHash: d.sessionHash,
    withheld: d.withheld,
  };
}
