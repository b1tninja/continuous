import { stoppedForLength } from "core/util/truncatedJson";

/**
 * Settings problems seen in what a local server did, not in what it reports
 * (the report's section 5.9). One plain sentence each, shown once per model
 * and value per webview session, and dismissable (ModelConfigNotice.tsx).
 * Nothing here edits the config.
 */
export interface ObservedSymptom {
  /** Holds the model and the value, so a changed value shows again. */
  id: string;
  model: string;
  text: string;
}

const count = (n: number) => n.toLocaleString("en-US");

/**
 * The sentence for a reply that stopped at the output limit the person set
 * on a local server, which would fill the room left with no limit at all.
 * Undefined for any other stop, a hosted model, or a limit nobody set.
 */
export function outputLimitSymptom(input: {
  model: string;
  stopReason: string | undefined;
  /** The limit this request was sent, after fitting it to the room. */
  maxTokens: number | undefined;
  /** The limit the person set, before that fit. */
  askedMaxTokens: number | undefined;
  /** `ModelDescription.maxTokensSource`. */
  maxTokensSource: string | undefined;
  local: boolean;
}): ObservedSymptom | undefined {
  if (!input.local || stoppedForLength(input.stopReason) !== true) {
    return undefined;
  }
  const asked = input.askedMaxTokens;
  if (input.maxTokensSource !== "config" || !asked) return undefined;
  // A limit lowered to the room left: the window, not the setting, ended it
  if (input.maxTokens !== asked) return undefined;
  return {
    id: `output-limit:${input.model}:${asked}`,
    model: input.model,
    text: `The reply stopped at the ${count(asked)}-token limit (maxTokens). Remove maxTokens for this server, which fills the room left without one, or raise it.`,
  };
}

let current: ObservedSymptom | undefined;
const shown = new Set<string>();
const listeners = new Set<() => void>();

/** Note a symptom; a symptom already noted this session is not shown again. */
export function noteSymptom(symptom: ObservedSymptom | undefined): void {
  if (!symptom || shown.has(symptom.id)) return;
  shown.add(symptom.id);
  current = symptom;
  for (const l of [...listeners]) l();
}

export function currentSymptom(): ObservedSymptom | undefined {
  return current;
}

export function clearSymptom(): void {
  current = undefined;
  for (const l of [...listeners]) l();
}

export function subscribeSymptoms(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** For tests. */
export function resetSymptoms(): void {
  current = undefined;
  shown.clear();
}
