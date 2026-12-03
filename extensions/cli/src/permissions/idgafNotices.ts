import type { Session } from "core/index.js";
import { getAuditTrail } from "core/tools/permissions/audit/global.js";
import {
  idgafAreasOf,
  idgafMarkOf,
  idgafStartLine,
} from "core/tools/permissions/idgafNotice.js";
import type { PolicyLevels } from "core/tools/permissions/policy.js";
import { noChecksOn } from "core/tools/permissions/safetyDegrees.js";

import { logger } from "../util/logger.js";
import { userNotice } from "../util/userNotice.js";

/**
 * The CLI's one-line session notices about IDGAF (plans/decisions-2026-11-15.md,
 * D-001, D-002, ID 5 and B21). They are said, never asked: nothing here waits
 * for an answer or changes a level. Deliberately light (no services, no
 * session module), so session.ts can call it.
 */

/** The flag that turned IDGAF on for this process, when one did. */
let flagSource: string | undefined;
let announced = false;

/** The audit kind B21 writes when a session runs at IDGAF. */
export const IDGAF_SESSION_KIND = "idgaf-session";
/** The audit kind B21 writes for a loosening read from the environment. */
export const ENV_LOOSENING_KIND = "env-loosening";

/** `--auto` or `--policy <spec>` raised an area to IDGAF at start-up. */
export function rememberIdgafFlag(source: string | undefined): void {
  flagSource = source;
}

/**
 * The line `--resume` prints for a session that ran at IDGAF or with no
 * safety check on (ID 5). Levels and checks belong to the process, not the
 * session: a resumed session gets the saved ones (permissions.yaml, which
 * `/policy` writes) and this run's flags, never the earlier run's flags.
 */
export const RESUMED_WITHOUT_IDGAF_NOTICE =
  "This session ran at IDGAF or with no safety check on. It resumes at your saved levels and checks: --auto or --policy from the earlier run is not carried over. Pass the flag again to use it.";

/** What is in force for this run: the levels and the safety-check switches. */
export interface LevelsInForce {
  levels: Partial<PolicyLevels>;
  builtin: Parameters<typeof idgafAreasOf>[1];
}

/**
 * Where `noteResumedSession` asks what is in force. Set once by the flag
 * processor, which can read policyLevels.ts; this module and session.ts cannot
 * import it (it pulls in the services) without a cycle.
 */
let inForce: (() => LevelsInForce) | undefined;

/** Tells `noteResumedSession` how to read the levels and switches of this run. */
export function rememberLevelsInForce(
  read: (() => LevelsInForce) | undefined,
): void {
  inForce = read;
}

/**
 * Called by session.ts on `--resume`: the IDGAF areas the session was saved
 * with are dropped (the session does not set a level) and the person is told
 * once that a flag of the earlier run is not carried over. Nothing is said when
 * a flag of this process turned IDGAF on again, nor when this run is already at
 * IDGAF or has no safety check on (from the saved file): the sentence would
 * mislead there. That is the test the start line uses.
 */
export function noteResumedSession(
  session: Session,
  now: LevelsInForce | undefined = inForce?.(),
): void {
  if (!session.idgafAreas?.length) return;
  delete session.idgafAreas;
  if (flagSource) return;
  if (now && idgafStartLine(now)) return;
  userNotice(RESUMED_WITHOUT_IDGAF_NOTICE, "resumed-without-idgaf");
}

/**
 * At the start of each main turn: the IDGAF line, once per process, while an
 * area is at the IDGAF level or no safety check is on, with a B21
 * `idgaf-session` audit record; and the session is marked so a later
 * `--resume` can say that a flag of that run is not carried over.
 */
export function announceIdgaf(
  levels: Partial<PolicyLevels>,
  builtin: Parameters<typeof idgafAreasOf>[1],
  session: Session | undefined,
): void {
  // The level says where rules are not read; the switches say which checks apply
  const line = idgafStartLine({ levels, builtin, source: flagSource });
  if (!line) return;
  // Web counts: it can be the only area at IDGAF
  const areas = idgafMarkOf(levels, builtin);
  if (session) {
    const marked = new Set([...(session.idgafAreas ?? []), ...areas]);
    session.idgafAreas = [...marked];
  }
  if (announced) return;
  announced = true;
  userNotice(line, "idgaf-start");
  try {
    getAuditTrail((m) => logger.warn(m)).setting({
      ...(session?.sessionId ? { session: session.sessionId } : {}),
      kind: IDGAF_SESSION_KIND,
      op: "set",
      source: flagSource ? "flag" : "cli-command",
      name: areas.join(", "),
      to: noChecksOn(builtin) ? "no checks on" : "rules not read",
      loosens: true,
      ...(flagSource ? { confirmed: "flag" as const } : {}),
    });
  } catch {
    // the audit never blocks a turn
  }
}

/**
 * B21: a loosening that came from an environment variable holds for every
 * run while it is set, unlike a session's IDGAF. Recorded once per process.
 */
export function auditEnvLoosening(
  variable: string,
  value: string,
  session?: string,
): void {
  try {
    getAuditTrail((m) => logger.warn(m)).setting({
      ...(session ? { session } : {}),
      kind: ENV_LOOSENING_KIND,
      op: "set",
      source: "env",
      name: variable,
      to: value,
      loosens: true,
    });
  } catch {
    // the audit never blocks start-up
  }
}

/** For tests: forget what was said. */
export function resetIdgafNotices(): void {
  flagSource = undefined;
  announced = false;
  inForce = undefined;
}
