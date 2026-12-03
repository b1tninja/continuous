import { useCallback, useContext, useState } from "react";
import { announce } from "../components/a11y/announcer";
import { IdeMessengerContext } from "../context/IdeMessenger";
import { isJetBrains } from "../util";
import { writeClipboardText } from "../util/copyAsMarkdown";

export default function useCopy(text: string | (() => string)) {
  const [copied, setCopied] = useState<boolean>(false);
  const ideMessenger = useContext(IdeMessengerContext);

  const copyText = useCallback(async () => {
    const textVal = typeof text === "string" ? text : text();
    const ok = await writeClipboardText(textVal, {
      jetBrains: isJetBrains(),
      post: (next) => ideMessenger.post("copyText", { text: next }),
    });
    if (!ok) {
      announce("Could not copy. The clipboard is blocked.");
      return;
    }
    announce("Copied");
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  }, [text, ideMessenger]);

  return { copied, copyText };
}
