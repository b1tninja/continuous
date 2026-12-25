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

/** What the panel shows: the server's own output, or what happened to it over time. */
export enum McpPanelKind {
  Log = "log",
  History = "history",
}

interface PanelText {
  method: "mcp/getLog" | "mcp/getEvents";
  testId: string;
  textTestId: string;
  show: string;
  hide: string;
  loading: string;
  empty: string;
  readError: string;
  aria: string;
  dropped: (lines: number) => string;
}

const PANELS: Record<McpPanelKind, PanelText> = {
  [McpPanelKind.Log]: {
    method: "mcp/getLog",
    testId: "mcp-server-log",
    textTestId: "mcp-log-text",
    show: "Show log",
    hide: "Hide log",
    loading: "Loading the log…",
    empty: "This server has written nothing yet",
    readError: "Could not read the log.",
    aria: "Server log",
    dropped: (lines) =>
      `Older output was dropped. Showing the most recent ${lines} lines.`,
  },
  [McpPanelKind.History]: {
    method: "mcp/getEvents",
    testId: "mcp-server-history",
    textTestId: "mcp-history-text",
    show: "Show history",
    hide: "Hide history",
    loading: "Loading the history…",
    empty: "Nothing has happened to this server yet",
    readError: "Could not read the history.",
    aria: "Server history",
    dropped: (lines) =>
      `Older events were dropped. Showing the most recent ${lines}.`,
  },
};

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

export function McpServerLog({
  serverId,
  kind = McpPanelKind.Log,
}: {
  serverId: string;
  kind?: McpPanelKind;
}) {
  const panel = PANELS[kind];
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
      const res = await ideMessenger.request(panel.method, { id: serverId });
      next =
        res.status === "success"
          ? { kind: "ready", log: res.content }
          : { kind: "error", message: panel.readError };
    } catch {
      next = { kind: "error", message: panel.readError };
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
  const panelId = `mcp-${kind}-${serverId}`;

  return (
    <div className="mx-2 mt-2" data-testid={panel.testId}>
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
        {open ? panel.hide : panel.show}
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
            <div className="text-xs text-description">{panel.loading}</div>
          )}
          {state.kind === "error" && (
            <div className="text-xs text-error" role="alert">
              {state.message}
            </div>
          )}
          {state.kind === "ready" &&
            (state.log.text === "" ? (
              <div className="text-xs text-description">{panel.empty}</div>
            ) : (
              <>
                {state.log.truncated && (
                  <div className="text-xs text-description">
                    {panel.dropped(state.log.lines)}
                  </div>
                )}
                <pre
                  className="m-0 max-h-60 overflow-auto rounded-sm bg-input p-2 font-mono text-xs break-words whitespace-pre-wrap"
                  data-testid={panel.textTestId}
                  tabIndex={0}
                  aria-label={panel.aria}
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
