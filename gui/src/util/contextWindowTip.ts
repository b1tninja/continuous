import type { ModelDescription } from "core";
import { formatNotch } from "core/llm/contextNotches";
import { isLocalApiBase } from "core/llm/localServers";
import type { CacheTip } from "./cacheTips";

/**
 * A window within this share of the detected one is the same window written
 * another way (128,000 and 131,072), and is not worth a tip.
 */
export const WINDOW_TIP_TOLERANCE = 0.03;

/**
 * At or below this share of the detected window, the setting costs the
 * person most of what the model can hold, which is a warning, not a note.
 */
export const WINDOW_TIP_WARN_BELOW = 0.5;

/** Providers whose window is what the person started the server with. */
const LOCAL_PROVIDERS = new Set([
  "ollama",
  "msty",
  "lmstudio",
  "llama.cpp",
  "llamafile",
  "lemonade",
  "text-gen-webui",
  "vllm",
]);

function isLocal(model: ModelDescription): boolean {
  if (LOCAL_PROVIDERS.has(model.provider?.toLowerCase() ?? "")) return true;
  return !!model.apiBase && isLocalApiBase(model.apiBase);
}

const count = (n: number) => n.toLocaleString("en-US");

/**
 * A tip when the context window written in the config is not the one this
 * model is detected to have. A saved value outlives what it was copied from:
 * Sonnet 4.6 added from the catalog at 200,000 stays at 200,000 after it was
 * published at 1,000,000, and older messages are then left out long before
 * the model needs it. The opposite (set above what the model takes) fails
 * requests. Nothing for a window the person has not set, a model with no
 * published window, a local server (there the window is a choice about
 * memory), or a difference too small to matter.
 */
export function contextWindowTip(
  model: ModelDescription | null | undefined,
): CacheTip | undefined {
  if (!model || model.contextLengthSource !== "config") return undefined;
  const set = model.contextLength;
  const detected = model.detectedContextLength;
  if (!set || !detected || set <= 0 || detected <= 0) return undefined;
  if (Math.abs(set - detected) / detected <= WINDOW_TIP_TOLERANCE) {
    return undefined;
  }
  if (isLocal(model)) return undefined;

  const lower = set < detected;
  const drastic = set / detected <= WINDOW_TIP_WARN_BELOW;
  return {
    // The setting is part of the id: a dismissal covers this value only
    id: `context-window-${set}`,
    severity: !lower || drastic ? "warning" : "info",
    title: lower
      ? `Context window is set to ${formatNotch(set)}, not ${formatNotch(detected)}`
      : `Context window is set above what this model takes`,
    body: lower
      ? `Your config sets the window to ${count(set)} tokens. This model is published at ${count(detected)}, ` +
        `so older messages are left out of requests sooner than they need to be. ` +
        `Remove \`contextLength\` from this model to use the published window, or set it to the size you want. ` +
        `Keep a smaller value on purpose if you are limiting cost.`
      : `Your config sets the window to ${count(set)} tokens. This model is published at ${count(detected)}, ` +
        `so a request near your limit can be refused by the provider. ` +
        `Remove \`contextLength\` from this model to use the published window.`,
    suggestion: `contextLength: ${detected}`,
  };
}
