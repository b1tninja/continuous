import type { ModelDescription } from "core";
import type { ResolvedValue } from "core/config/modelEdit/valueState";
import { DEFAULT_CONTEXT_LENGTH } from "core/llm/constants";
import {
  contextNotches,
  formatNotch,
  nearestNotchIndex,
} from "core/llm/contextNotches";
import type { CapacityEntry } from "core/util/measuredCapacity";
import { CapacityLimitNote } from "./CapacityLimitNote";
import { ValueState } from "./ValueState";

const inputClass =
  "box-border w-full rounded-default border border-solid border-input-border bg-input px-2 py-1 text-xs text-input-foreground placeholder:text-input-placeholder focus:outline focus:outline-1 focus:outline-border-focus aria-[invalid=true]:border-error";

function windowNote(
  source: ModelDescription["contextLengthSource"] | undefined,
  published: number,
): string {
  const n = published.toLocaleString();
  if (source === "unknown") {
    return `No published window is known for this model. ${DEFAULT_CONTEXT_LENGTH.toLocaleString()} is in use until you set one.`;
  }
  if (source === "provider") {
    return `The provider reported a window of ${n} tokens. The slider starts there. Raise or lower it to set your own.`;
  }
  if (source === "published") {
    return `Published window for this model: ${n} tokens. The slider starts there. Raise or lower it to set your own.`;
  }
  if (source === "config") {
    return `This window is set in your configuration (${n} tokens). Move the slider to change it.`;
  }
  return `Window in use: ${n} tokens. ${DEFAULT_CONTEXT_LENGTH.toLocaleString()} is used only when no window is known.`;
}

/**
 * The context window for one model: the published size, a slider, and a
 * number. An empty value means "use the published window".
 */
export function ContextLengthControl({
  value,
  onChange,
  error,
  published,
  source,
  capacity,
  inputId = "context-length-number",
  testId = "context-length-slider",
  state,
  onGo,
}: {
  value: string;
  onChange: (value: string) => void;
  error?: string;
  published?: number;
  source?: ModelDescription["contextLengthSource"];
  /** The size the model's server ran out of room at, when it is remembered. */
  capacity?: { entry: CapacityEntry; title?: string };
  inputId?: string;
  testId?: string;
  /** The window's value state: shown in place of the "default" texts, with Reset. */
  state?: ResolvedValue;
  /** Opens the layer an inherited window comes from. */
  onGo?: () => void;
}) {
  const written = parseTokens(value);
  const fallback =
    published && published > 0 ? published : DEFAULT_CONTEXT_LENGTH;
  const shown = written ?? fallback;
  // The slider stops at notches (8K, 32K, 128K, 1M ...), the model's own
  // window and the value now; the number box takes any value
  const notches = contextNotches({ published: fallback, current: shown });
  const notchIndex = nearestNotchIndex(notches, shown);
  const usingDefault = written === undefined;
  return (
    <div className="flex flex-col gap-1">
      <label htmlFor={inputId} className="text-xs font-medium">
        Context length (tokens)
      </label>
      {/* "Set in your configuration" is wrong for a window a layer under the entry wrote: the state line names that layer */}
      {!(state && source === "config" && !state.setByUser) && (
        <span className="text-2xs text-description-muted">
          {windowNote(source, fallback)}
        </span>
      )}
      {capacity && (
        <CapacityLimitNote entry={capacity.entry} title={capacity.title} />
      )}
      <input
        type="range"
        data-testid={testId}
        aria-label="Context length"
        aria-valuetext={`${formatNotch(notches[notchIndex])} tokens`}
        list={`${inputId}-notches`}
        className="h-4 w-full cursor-pointer accent-blue-400"
        min={0}
        max={notches.length - 1}
        step={1}
        value={notchIndex}
        onChange={(e) => onChange(String(notches[Number(e.target.value)]))}
      />
      <datalist id={`${inputId}-notches`}>
        {notches.map((_, i) => (
          <option key={i} value={i} />
        ))}
      </datalist>
      <div
        className="flex justify-between text-2xs text-description-muted tabular-nums"
        aria-hidden="true"
      >
        <span>{formatNotch(notches[0])}</span>
        <span data-testid={`${testId}-label`}>
          {formatNotch(notches[notchIndex])}
        </span>
        <span>{formatNotch(notches[notches.length - 1])}</span>
      </div>
      <div className="flex items-center gap-2">
        <input
          id={inputId}
          data-testid={inputId}
          type="text"
          inputMode="numeric"
          className={inputClass}
          aria-invalid={error ? true : undefined}
          aria-describedby={state ? `${inputId}-state` : undefined}
          value={value}
          placeholder={String(fallback)}
          onChange={(e) => onChange(e.target.value)}
        />
        {!state && !usingDefault && (
          <button
            type="button"
            className="cursor-pointer border-none bg-transparent p-0 text-2xs whitespace-nowrap text-link underline"
            onClick={() => onChange("")}
          >
            Use default
          </button>
        )}
      </div>
      {state && (
        <ValueState
          id={`${inputId}-state`}
          testId="context-length-state"
          state={state}
          label="Context length"
          onReset={() => onChange("")}
          onGo={onGo}
        />
      )}
      {!state && usingDefault && (
        <span className="text-2xs text-description-muted">
          {`Showing ${fallback.toLocaleString()} tokens. Move the slider or type a number to save your own.`}
        </span>
      )}
      {error && (
        <span className="text-2xs text-error" role="alert">
          {error}
        </span>
      )}
    </div>
  );
}

function parseTokens(raw: string): number | undefined {
  if (raw.trim() === "") return undefined;
  const n = Number(raw.trim());
  return Number.isInteger(n) && n >= 1 ? n : undefined;
}

/** A saved window, or undefined when the field is still the published default. */
export function contextLengthOverride(
  raw: string | undefined,
): number | undefined {
  if (raw === undefined) return undefined;
  return parseTokens(raw);
}
