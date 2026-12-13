import { useContext, useEffect } from "react";
import { IdeMessengerContext } from "../context/IdeMessenger";
import { isJetBrains, isMetaEquivalentKeyPressed } from "../util";
import { writeClipboardFlavors } from "../util/copyAsMarkdown";
import { takeSelectionCopy } from "../util/selectionCopyHtml";

/** How long a `copy` event has to arrive after Ctrl+C before the fallback. */
export const COPY_FALLBACK_MS = 100;

/**
 * Ctrl+C (Cmd+C) with a selection, for hosts whose own copy does not reach
 * the system clipboard. This used to write the selection as plain text 100 ms
 * after every Ctrl+C, which replaced the formatted copy the chat had just
 * made. Now it writes only when no `copy` event ran in that time, and in
 * JetBrains, where the IDE writes the clipboard (`copyText`). Either way it
 * writes what the chat's copy handler produced, formatting included, or the
 * selected text when the selection is not in a rendered message.
 */
export function useCopyKeyFallback() {
  const ideMessenger = useContext(IdeMessengerContext);

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (!isMetaEquivalentKeyPressed(event) || event.code !== "KeyC") {
        return;
      }
      const selection = window.getSelection()?.toString();
      if (!selection) return;
      let sawCopy = false;
      const onCopy = () => {
        sawCopy = true;
      };
      document.addEventListener("copy", onCopy, true);
      setTimeout(() => {
        document.removeEventListener("copy", onCopy, true);
        const jetBrains = isJetBrains();
        if (sawCopy && !jetBrains) return;
        const flavors = takeSelectionCopy() ?? { plain: selection };
        void writeClipboardFlavors(flavors, {
          jetBrains,
          post: (payload) => ideMessenger.post("copyText", payload),
        });
      }, COPY_FALLBACK_MS);
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [ideMessenger]);
}
