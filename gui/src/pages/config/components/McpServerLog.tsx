import { ChevronDownIcon, ChevronRightIcon } from "@heroicons/react/24/outline";
import { useCallback, useContext, useRef, useState } from "react";
import { IdeMessengerContext } from "../../../context/IdeMessenger";
import useCopy from "../../../hooks/useCopy";
import { Button } from "../../../components/ui";

/*
  The Logs panel on a local MCP server's card: what the server has written to
  stderr, kept and masked by core (mcp/getLog). It is text only, never
  rendered as HTML: a server chooses what it prints.
*/

interface ServerLog {
  text: string;
  truncated: boolean;
  lines: number;
}

type LogState =
  | { kind: "idle" }
  | { kind: "loading" }
  | { kind: "ready"; log: ServerLog }
  | { kind: "error"; message: string };

export function McpServerLog({ serverId }: { serverId: string }) {
  const ideMessenger = useContext(IdeMessengerContext);
  const [open, setOpen] = useState(false);
  const [state, setState] = useState<LogState>({ kind: "idle" });
  // Only the newest request may set the state
  const latest = useRef(0);

  const load = useCallback(async () => {
    const mine = ++latest.current;
    setState((prev) => (prev.kind === "ready" ? prev : { kind: "loading" }));
    let next: LogState;
    try {
      const res = await ideMessenger.request("mcp/getLog", { id: serverId });
      next =
        res.status === "success"
          ? { kind: "ready", log: res.content }
          : { kind: "error", message: "Could not read the log." };
    } catch {
      next = { kind: "error", message: "Could not read the log." };
    }
    if (mine === latest.current) setState(next);
  }, [ideMessenger, serverId]);

  const toggle = () => {
    const next = !open;
    setOpen(next);
    // The first time only: Refresh fetches again
    if (next && state.kind === "idle") void load();
  };

  const text = state.kind === "ready" ? state.log.text : "";
  const { copyText, copied } = useCopy(text);
  const panelId = `mcp-log-${serverId}`;

  return (
    <div className="mx-2 mt-2" data-testid="mcp-server-log">
      <button
        type="button"
        className="flex cursor-pointer items-center gap-x-1 border-none bg-transparent p-0 text-xs text-description"
        aria-expanded={open}
        aria-controls={panelId}
        onClick={toggle}
      >
        {open ? (
          <ChevronDownIcon className="h-3 w-3" />
        ) : (
          <ChevronRightIcon className="h-3 w-3" />
        )}
        {open ? "Hide log" : "Show log"}
      </button>
      {open && (
        <div id={panelId} className="mt-1 space-y-1">
          <div className="flex items-center gap-x-1">
            <Button
              variant="ghost"
              size="sm"
              className="my-0"
              onClick={() => void load()}
              disabled={state.kind === "loading"}
            >
              Refresh
            </Button>
            <Button
              variant="ghost"
              size="sm"
              className="my-0"
              onClick={copyText}
              disabled={text === ""}
            >
              {copied ? "Copied" : "Copy"}
            </Button>
          </div>
          {state.kind === "loading" && (
            <div className="text-xs text-description">Loading the log…</div>
          )}
          {state.kind === "error" && (
            <div className="text-xs text-error" role="alert">
              {state.message}
            </div>
          )}
          {state.kind === "ready" &&
            (state.log.text === "" ? (
              <div className="text-xs text-description">
                This server has written nothing yet
              </div>
            ) : (
              <>
                {state.log.truncated && (
                  <div className="text-xs text-description">
                    Older output was dropped. Showing the most recent{" "}
                    {state.log.lines} lines.
                  </div>
                )}
                <pre
                  className="m-0 max-h-60 overflow-auto rounded-sm bg-input p-2 font-mono text-xs break-words whitespace-pre-wrap"
                  data-testid="mcp-log-text"
                  tabIndex={0}
                  aria-label="Server log"
                >
                  {state.log.text}
                </pre>
              </>
            ))}
        </div>
      )}
    </div>
  );
}
