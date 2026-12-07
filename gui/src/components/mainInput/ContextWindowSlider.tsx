import { useContext, useEffect, useState } from "react";

import {
  contextNotches,
  formatNotch,
  nearestNotchIndex,
} from "core/llm/contextNotches";
import { IdeMessengerContext } from "../../context/IdeMessenger";

/**
 * The selected model's context window, adjustable from the context details:
 * a slider that moves between notches and saves `contextLength` on the
 * model's entry when it is let go (the same preview-then-save the model
 * dialog uses). A model whose settings cannot be written here (a hub
 * assistant, a block) says why instead.
 */
export function ContextWindowSlider({
  title,
  window,
  unknown,
}: {
  title: string;
  /** The window in use now. */
  window: number;
  /** No window is known: the value shown is a stand-in. */
  unknown?: boolean;
}) {
  const ideMessenger = useContext(IdeMessengerContext);
  const [draft, setDraft] = useState(window);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();

  // Follow the config when it reloads with the new value
  useEffect(() => setDraft(window), [window]);

  const notches = contextNotches({ current: window });
  const index = nearestNotchIndex(notches, draft);

  const commit = async (tokens: number) => {
    if (tokens === window) return;
    setBusy(true);
    setError(undefined);
    try {
      const ops = [{ path: ["contextLength"], value: tokens }];
      const preview = await ideMessenger.request("config/previewModelEdit", {
        title,
        ops,
      });
      if (preview.status !== "success") {
        throw new Error(String(preview.error ?? "Could not check the change."));
      }
      const p = preview.content;
      if (p.error || p.errors.length > 0 || !p.baseHash) {
        throw new Error(
          p.error ?? p.errors[0]?.message ?? "This change cannot be saved.",
        );
      }
      const saved = await ideMessenger.request("config/saveModelEdit", {
        title,
        ops,
        baseHash: p.baseHash,
      });
      if (saved.status !== "success") {
        throw new Error(String(saved.error ?? "Could not save."));
      }
      if (saved.content.error) throw new Error(saved.content.error);
    } catch (e) {
      setDraft(window);
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex flex-col gap-0.5" data-testid="context-window-slider">
      <label
        htmlFor="context-window-range"
        className="flex justify-between gap-2"
      >
        <span className="font-semibold">Window</span>
        <span className="tabular-nums" data-testid="context-window-value">
          {formatNotch(notches[index])} tokens{unknown ? " (assumed)" : ""}
        </span>
      </label>
      <input
        id="context-window-range"
        type="range"
        className="h-4 w-full cursor-pointer accent-blue-400"
        min={0}
        max={notches.length - 1}
        step={1}
        value={index}
        disabled={busy}
        aria-valuetext={`${formatNotch(notches[index])} tokens`}
        onChange={(e) => setDraft(notches[Number(e.target.value)])}
        onPointerUp={() => void commit(notches[index])}
        onKeyUp={() => void commit(notches[index])}
      />
      {error && (
        <span className="text-error" role="alert">
          {error}
        </span>
      )}
    </div>
  );
}
