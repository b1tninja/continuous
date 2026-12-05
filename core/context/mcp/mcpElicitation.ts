import { getAuditTrail } from "../../tools/permissions/audit/global";
import {
  policyLevelLabel,
  questionsNeverAsk,
  type PolicyLevel,
} from "../../tools/permissions/policy";
import {
  parseElicitationForm,
  validateElicitationContent,
  type ElicitField,
} from "./mcpElicitationForm";
import { declineElicitation, type InputRequestHandler } from "./mcpMrtr";

/**
 * What the client says to a server that asks the person something
 * (`elicitation/create`). A host that can put a form in front of the person
 * registers an `ElicitationAsker`; without one every request is declined.
 * Where Questions is Delegate the server's own defaults answer it when it has
 * them for every field, because the person said nobody is asked and nothing
 * waits; a form that has no default for a field, asks for a secret, or sends
 * the person to a page (url mode) is declined, never filled in with an
 * invented value. Url mode is never opened for the person.
 */

export type ElicitationResponse =
  | { action: "accept"; content: Record<string, unknown> }
  | { action: "decline" | "cancel" };

/** What a host shows the person: the server, its message and the fields. */
export interface ElicitationQuestion {
  server: string;
  message: string;
  fields: ElicitField[];
  signal?: AbortSignal;
}

/** A host's way of asking. It resolves `cancel` when the person dismisses it. */
export interface ElicitationAsker {
  ask(question: ElicitationQuestion): Promise<ElicitationResponse>;
  /** The host's own Questions level, when it keeps one apart from core's. */
  level?: () => PolicyLevel | undefined;
}

let registeredAsker: ElicitationAsker | undefined;

export function setElicitationAsker(asker: ElicitationAsker | undefined): void {
  registeredAsker = asker;
}

export function getElicitationAsker(): ElicitationAsker | undefined {
  return registeredAsker;
}

/** A field that asks for something only the person holds. */
const SECRET_FIELD =
  /pass(word|phrase|code)?\b|secret|token|api[-_ ]?key|credential|private[-_ ]?key|\bpin\b|\botp\b|2fa|mfa/i;

export interface ElicitationOutcome {
  response: { action: "accept" | "decline"; content?: Record<string, unknown> };
  /** What was done and why, one sentence, for the audit trail */
  note: string;
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

/** Pure: how an `elicitation/create` request is answered when nobody is asked. */
export function answerElicitationWithoutAsking(
  params: Record<string, unknown> | undefined,
): ElicitationOutcome {
  const declined = (why: string): ElicitationOutcome => ({
    response: { action: "decline" },
    note: `Declined: ${why}`,
  });
  if (params?.mode === "url") {
    return declined(
      "the server sends the person to a page, which nobody is here to open",
    );
  }
  const schema = params?.requestedSchema;
  const properties = isRecord(schema) ? schema.properties : undefined;
  if (!isRecord(properties) || Object.keys(properties).length === 0) {
    return declined("the form has no fields with a default to answer from");
  }
  const required = new Set(
    isRecord(schema) && Array.isArray(schema.required)
      ? schema.required.filter((r): r is string => typeof r === "string")
      : [],
  );
  const content: Record<string, unknown> = {};
  for (const [name, raw] of Object.entries(properties)) {
    const field = isRecord(raw) ? raw : {};
    const text = [name, field.title, field.description]
      .filter((t) => typeof t === "string")
      .join(" ");
    if (field.format === "password" || SECRET_FIELD.test(text)) {
      return declined(
        `field "${name}" asks for a secret, which is never invented`,
      );
    }
    if (field.default === undefined) {
      if (required.has(name)) {
        return declined(
          `required field "${name}" has no default, and none is invented`,
        );
      }
      continue;
    }
    content[name] = field.default;
  }
  if (Object.keys(content).length === 0) {
    return declined("the form has no fields with a default to answer from");
  }
  return {
    response: { action: "accept", content },
    note: `Accepted with the server's own defaults for ${Object.keys(content).join(", ")}`,
  };
}

/**
 * The handler a modern MCP client uses. `level` is read at the time of the
 * request, so a change of the Questions level applies to the next one.
 */
export function elicitationHandler(
  level: () => PolicyLevel | undefined,
  record: (note: string) => void = recordElicitation,
  server = "MCP server",
  getAsker: () => ElicitationAsker | undefined = getElicitationAsker,
  signal?: AbortSignal,
): InputRequestHandler {
  return async (key, request) => {
    if (request.method !== "elicitation/create") {
      return declineElicitation(key, request);
    }
    return resolveElicitation({
      server,
      params: request.params,
      level,
      asker: getAsker(),
      record,
      signal,
    });
  };
}

/**
 * One `elicitation/create` request, answered. Delegate answers from the server's
 * defaults; otherwise the host's asker is asked and what comes back is checked
 * against the server's schema before it is sent. No asker, url mode, a form
 * the asker cannot show, or an answer that does not fit: declined.
 */
export async function resolveElicitation(args: {
  server: string;
  params: Record<string, unknown> | undefined;
  level: () => PolicyLevel | undefined;
  asker: ElicitationAsker | undefined;
  record?: (note: string) => void;
  signal?: AbortSignal;
}): Promise<ElicitationResponse> {
  const record = args.record ?? recordElicitation;
  const message = String(args.params?.message ?? "").slice(0, 120);
  const level = args.asker?.level?.() ?? args.level();
  if (questionsNeverAsk(level)) {
    const outcome = answerElicitationWithoutAsking(args.params);
    record(`${outcome.note} (${message})`);
    return outcome.response as ElicitationResponse;
  }
  if (!args.asker) return { action: "decline" };
  const form = parseElicitationForm(args.params);
  if (!form) return { action: "decline" };
  let answer: ElicitationResponse;
  try {
    answer = await args.asker.ask({
      server: args.server,
      message: form.message,
      fields: form.fields,
      signal: args.signal,
    });
  } catch {
    return { action: "cancel" };
  }
  if (answer.action !== "accept") return answer;
  const problem = validateElicitationContent(form.fields, answer.content);
  return problem ? { action: "decline" } : answer;
}

function recordElicitation(note: string): void {
  try {
    getAuditTrail().decision({
      callId: `mcp-elicitation-${Date.now()}`,
      tool: "mcp:elicitation",
      args: "{}",
      policy: note.startsWith("Accepted") ? "allow" : "deny",
      by: "system",
      source: `Questions: ${policyLevelLabel("questions", "delegate")}`,
      reason: note,
    });
  } catch {
    // the audit never blocks a call
  }
}

let currentLevel: PolicyLevel | undefined;

/** The Questions level of the latest policy check core was given. */
export function setQuestionsLevel(level: PolicyLevel | undefined): void {
  currentLevel = level;
}

export function currentQuestionsLevel(): PolicyLevel | undefined {
  return currentLevel;
}
