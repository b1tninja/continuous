import type { McpWizardParseResponse } from "core/config/mcpWizard/protocolHandlers";
import { useContext, useId, useState } from "react";

import { IdeMessengerContext } from "../../context/IdeMessenger";
import { Button } from "../ui";

/**
 * "Find a server in a folder": core reads the project's own files (nothing
 * in them is run) and answers like a paste does.
 */
export function LocalServerFolder({
  onFound,
}: {
  onFound: (content: McpWizardParseResponse) => void;
}) {
  const ideMessenger = useContext(IdeMessengerContext);
  const id = useId();
  const [folder, setFolder] = useState("");
  const [note, setNote] = useState<string>();

  const look = async (dir: string) => {
    if (!dir.trim()) return;
    setNote(undefined);
    const res = await ideMessenger.request("mcp/detectFolder", {
      folder: dir.trim(),
    });
    if (res.status !== "success") {
      setNote(String(res.error ?? "Could not read that folder."));
      return;
    }
    onFound(res.content);
  };

  const browse = async () => {
    const res = await ideMessenger.request("pickFolder", undefined);
    if (res.status !== "success") {
      setNote("This editor cannot open a folder dialog. Type the path.");
      return;
    }
    if (res.content) {
      setFolder(res.content);
      await look(res.content);
    }
  };

  return (
    <div className="flex min-w-0 flex-col gap-1">
      <label htmlFor={id} className="text-xs font-medium">
        Find a server in a project folder
      </label>
      <div className="flex min-w-0 items-center gap-1">
        <input
          id={id}
          className="min-h-6 w-full min-w-0 rounded border border-solid border-border bg-input px-2 py-1 font-mono text-xs text-input-foreground"
          value={folder}
          spellCheck={false}
          placeholder="Folder of a Python or Node project"
          onChange={(e) => setFolder(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              void look(folder);
            }
          }}
        />
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="my-0 shrink-0"
          onClick={() => void browse()}
        >
          Browse
        </Button>
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="my-0 shrink-0"
          disabled={!folder.trim()}
          onClick={() => void look(folder)}
        >
          Look
        </Button>
      </div>
      {note && (
        <p className="m-0 text-2xs text-warning" role="status">
          {note}
        </p>
      )}
    </div>
  );
}
