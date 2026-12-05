import type {
  ElicitationAsker,
  ElicitationResponse,
} from "core/context/mcp/mcpElicitation.js";
import { setElicitationAsker } from "core/context/mcp/mcpElicitation.js";
import {
  coerceAnswer,
  type ElicitField,
} from "core/context/mcp/mcpElicitationForm.js";
import type { PolicyLevel } from "core/tools/permissions/policy.js";

import { notifyPerson } from "../notify/attention.js";
import { getPolicyLevels } from "../permissions/policyLevels.js";
import { quizService, type QuizQuestion } from "../services/QuizService.js";

const MAX_TRIES = 3;
const ANSWER = "Answer";
const DECLINE = "Decline";

export interface CliElicitationDeps {
  /**
   * Put one question to the person and wait (the quiz prompt in the TUI). An
   * abort of `signal` closes the prompt and resolves with an empty answer.
   */
  ask: (question: QuizQuestion, signal?: AbortSignal) => Promise<string>;
  /** No one is at a prompt: serve, `-p`, a loop worker */
  isHeadless: () => boolean;
  level?: () => PolicyLevel | undefined;
  /** Tell the person something is waiting for them */
  notify?: () => void;
}

/** The question a field becomes: choices for an enum or a boolean, free text otherwise. */
export function fieldQuestion(
  server: string,
  field: ElicitField,
): QuizQuestion {
  const hint =
    field.kind === "multienum"
      ? " (choose one or more, separated by commas)"
      : "";
  const detail = field.description ? ` - ${field.description}` : "";
  const skip = field.required ? "" : " (optional)";
  const question = `${server}: ${field.title}${detail}${hint}${skip}`;
  const fallback =
    field.default === undefined
      ? undefined
      : Array.isArray(field.default)
        ? field.default.join(", ")
        : String(field.default);
  if (field.kind === "boolean") {
    return {
      question,
      options: ["Yes", "No"],
      defaultAnswer:
        fallback === undefined ? undefined : fallback === "true" ? "Yes" : "No",
    };
  }
  if (field.kind === "enum") {
    return {
      question,
      options: field.options?.map((o) => o.label),
      defaultAnswer: field.options?.find((o) => o.value === fallback)?.label,
    };
  }
  return { question, defaultAnswer: fallback };
}

/**
 * Asks the person in the terminal, one question per field, after one question
 * that says who is asking and lets them decline the whole form. Headless runs
 * decline: nobody is there, and nothing is invented.
 */
export function createCliElicitationAsker(
  deps: CliElicitationDeps,
): ElicitationAsker {
  return {
    level: deps.level,
    async ask({
      server,
      message,
      fields,
      signal,
    }): Promise<ElicitationResponse> {
      if (deps.isHeadless()) return { action: "decline" };
      deps.notify?.();
      if (signal?.aborted) return { action: "cancel" };
      const gate = await deps.ask(
        {
          question: `${server} asks for ${fields.length === 1 ? "one answer" : `${fields.length} answers`}${message ? `: ${message}` : ""}`,
          options: [ANSWER, DECLINE],
          defaultAnswer: DECLINE,
        },
        signal,
      );
      // The server gave up while the question was open: it is closed, not declined
      if (signal?.aborted) return { action: "cancel" };
      if (gate !== ANSWER) return { action: "decline" };
      const content: Record<string, unknown> = {};
      for (const field of fields) {
        let settled = false;
        for (let attempt = 0; attempt < MAX_TRIES && !settled; attempt++) {
          if (signal?.aborted) return { action: "cancel" };
          const raw = await deps.ask(fieldQuestion(server, field), signal);
          if (signal?.aborted) return { action: "cancel" };
          const result = coerceAnswer(field, raw);
          if (result.ok) {
            if (result.value !== undefined) content[field.name] = result.value;
            settled = true;
          }
        }
        if (!settled) return { action: "decline" };
      }
      return { action: "accept", content };
    },
  };
}

/** Let MCP servers ask the person in this process. Safe to call again. */
export function registerCliElicitation(isHeadless: () => boolean): void {
  setElicitationAsker(
    createCliElicitationAsker({
      ask: (q, signal) => quizService.askQuestion(q, signal),
      isHeadless,
      level: () => getPolicyLevels().questions,
      notify: () => notifyPerson({ kind: "question" }),
    }),
  );
}
