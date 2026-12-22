import { SignalSlashIcon } from "@heroicons/react/24/outline";
import { useNavigate } from "react-router-dom";

import { useNow } from "../../../../hooks/useNow";
import {
  type ServerDown,
  summarizeServersDown,
} from "../../../../util/serversDown";
import { ToolTip } from "../../../gui/Tooltip";

/**
 * Beside the warning triangle while an MCP server is down: a plug with no
 * signal, and a count when there is more than one. It names the servers and
 * how long each has been down, and leads to the MCP servers page, where each
 * has its reason, History and Try again. It is mounted only while something
 * is down, so the clock that keeps "down 5 min" current runs only then.
 */
export function ServersDownButton({ down }: { down: readonly ServerDown[] }) {
  const navigate = useNavigate();
  const now = useNow();
  const summary = summarizeServersDown(down, now);
  if (!summary) return null;
  const open = () => void navigate(summary.route);
  return (
    <ToolTip delayShow={700} content={summary.label}>
      <div
        role="button"
        tabIndex={0}
        aria-label={summary.label}
        onClick={open}
        onKeyDown={(e) => {
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            open();
          }
        }}
        data-testid="block-settings-toolbar-servers-down"
        className="relative flex cursor-pointer items-center gap-0.5 rounded-full px-1.5 py-1 select-none sm:px-1.5"
      >
        <SignalSlashIcon
          className="h-[13px] w-[13px] shrink-0 text-warning"
          aria-hidden="true"
        />
        {summary.count > 1 && (
          <span
            className="text-2xs text-warning tabular-nums"
            data-testid="block-settings-toolbar-servers-down-count"
            aria-hidden="true"
          >
            {summary.count}
          </span>
        )}
      </div>
    </ToolTip>
  );
}
