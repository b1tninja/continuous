import { getAuditTrail } from "../../tools/permissions/audit/global";
import {
  policyLevelLabel,
  questionsNeverAsk,
  type PolicyLevel,
} from "../../tools/permissions/policy";
import {
  checkElicitationUrl,
  looksLikeSecretText,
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
  | { action: "accept"; content?: Record<string, unknown> }
  | { action: "decline" | "cancel" };

/** A server asks the person to open a page: who, why, and where. */
export interface ElicitationUrlQuestion {
  server: string;
  message: string;
  /** The checked address (https, or http to this machine) */
  url: string;
  signal?: AbortSignal;
  unasked?: (reason: string) => void;
}

/** What the host shows the person: the server, its message and the fields. */
export interface ElicitationQuestion {
  server: string;
  message: string;
  fields: ElicitField[];
  /** False when the form could not be shown in full (only the message and Decline) */
  complete?: boolean;
  signal?: AbortSignal;
  /**
   * The asker calls this when it answers cancel or decline without the person
   * having been asked (no chat on screen, a timeout): the reason is made visible.
   */
  unasked?: (reason: string) => void;
}

/** A host's way of asking. It resolves `cancel` when the person dismisses it. */
export interface ElicitationAsker {
  ask(question: ElicitationQuestion): Promise<ElicitationResponse>;
  /**
   * Show the person a page the server wants them to open, and open it only
   * when they agree. `accept` means they agreed and it was opened. A host
   * without this does not support url mode, and the capability is not
   * declared.
   */
  askUrl?(question: ElicitationUrlQuestion): Promise<ElicitationResponse>;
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

/**
 * What a modern request declares in `clientCapabilities`. Read at request
 * time: a host that can ask (or a caller with its own handler) declares form
 * elicitation, because servers such as Google's decide per request whether
 * they may ask at all.
 */
export function modernClientCapabilities(
  hasHandler = false,
): Record<string, unknown> {
  return hasHandler || getElicitationAsker()
    ? {
        elicitation: {
          form: {},
          ...(getElicitationAsker()?.askUrl ? { url: {} } : {}),
        },
      }
    : {};
}

const pendingForms = new Map<string, number>();

/** Forms of this server that are open and waiting for the person right now. */
export function elicitationPending(server: string): number {
  return pendingForms.get(server) ?? 0;
}

function beginForm(server: string): () => void {
  pendingForms.set(server, elicitationPending(server) + 1);
  let ended = false;
  return () => {
    if (ended) return;
    ended = true;
    const n = elicitationPending(server) - 1;
    if (n > 0) pendingForms.set(server, n);
    else pendingForms.delete(server);
  };
}

/**
 * A question that was answered without the person being asked. Hosts show it
 * (a toast in the IDE, a warning line in `cn`); the server's log keeps it.
 */
export interface ElicitationNotice {
  server: string;
  /** One or two plain sentences, ready to show */
  text: string;
}

let noticeSink: ((notice: ElicitationNotice) => void) | undefined;

export function setElicitationNoticeSink(
  sink: ((notice: ElicitationNotice) => void) | undefined,
): void {
  noticeSink = sink;
}

/** The sentence for a question declined without asking, and who sees it. */
export function reportUnasked(
  server: string,
  reason: string,
  message: string,
  log?: (line: string) => void,
): void {
  const quoted = message ? ` ("${message}")` : "";
  const text = `${server} asked you a question and it was declined without asking you: ${reason}${quoted}`;
  try {
    log?.(text);
  } catch {
    // a log never blocks an answer
  }
  try {
    noticeSink?.({ server, text });
  } catch {
    // nor does a notice
  }
}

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
    if (
      field.format === "password" ||
      looksLikeSecretText([name, field.title, field.description] as string[])
    ) {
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
  log?: (line: string) => void,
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
      log,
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
  /** The server's log line sink */
  log?: (line: string) => void;
}): Promise<ElicitationResponse> {
  const record = args.record ?? recordElicitation;
  const message = String(args.params?.message ?? "").slice(0, 120);
  const unasked = (reason: string) =>
    reportUnasked(args.server, reason, message, args.log);
  const level = args.asker?.level?.() ?? args.level();
  if (questionsNeverAsk(level)) {
    const outcome = answerElicitationWithoutAsking(args.params);
    record(`${outcome.note} (${message})`);
    if (outcome.response.action !== "accept") {
      unasked(
        `${outcome.note.replace(/^Declined: /, "")}. At the Delegate level nobody is asked, so a question with a required field that has no default is declined; use another Questions level to answer it yourself`,
      );
    }
    return outcome.response as ElicitationResponse;
  }
  if (!args.asker) {
    unasked("this host has no way to show a question");
    return { action: "decline" };
  }
  if (args.params?.mode === "url") {
    const check = checkElicitationUrl(args.params);
    if (!check.ok) {
      unasked(`the server's page was not opened: ${check.reason}`);
      return { action: "decline" };
    }
    if (!args.asker.askUrl) {
      unasked("the server sends you to a page, which this host cannot open");
      return { action: "decline" };
    }
    const endUrl = beginForm(args.server);
    try {
      return await args.asker.askUrl({
        server: args.server,
        message: check.request.message,
        url: check.request.url.toString(),
        signal: args.signal,
        unasked,
      });
    } catch (e) {
      unasked(
        `showing it failed (${e instanceof Error ? e.message : String(e)})`,
      );
      return { action: "cancel" };
    } finally {
      endUrl();
    }
  }
  const form = parseElicitationForm(args.params);
  if (!form) {
    unasked(
      args.params?.mode === "url"
        ? "the server sends you to a page, which is never opened for you"
        : "the form is not one that can be shown",
    );
    return { action: "decline" };
  }
  let answer: ElicitationResponse;
  // The server's tool call does not run out of time while the person reads
  const endForm = beginForm(args.server);
  try {
    answer = await args.asker.ask({
      server: args.server,
      message: form.message,
      fields: form.fields,
      complete: form.complete,
      signal: args.signal,
      unasked,
    });
  } catch (e) {
    unasked(
      `showing it failed (${e instanceof Error ? e.message : String(e)})`,
    );
    return { action: "cancel" };
  } finally {
    endForm();
  }
  if (answer.action !== "accept") return answer;
  const problem = validateElicitationContent(form.fields, answer.content);
  if (problem) {
    unasked(`the answer did not fit the server's form (${problem})`);
    return { action: "decline" };
  }
  return answer;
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
