import { SHOW_MESSAGE_TIMES_DEFAULT } from "core/util/constants";
import { useAppSelector } from "../../redux/hooks";
import { formatMessageTime, formatRunTime } from "../../util/messageTime";

interface MessageTimeProps {
  /** When it happened (ms since the epoch); nothing is shown without one. */
  at: number | undefined;
  /** How long it ran, shown after the time (a tool call). */
  durationMs?: number;
  className?: string;
}

/**
 * When a message or tool call happened, small and dimmed, with the full date
 * on hover. Hidden with `ui.showMessageTimes: false`, and for items from a
 * session saved before times were kept.
 */
export function MessageTime({ at, durationMs, className }: MessageTimeProps) {
  const show = useAppSelector(
    (s) => s.config.config.ui?.showMessageTimes ?? SHOW_MESSAGE_TIMES_DEFAULT,
  );
  const time = show ? formatMessageTime(at) : undefined;
  if (!time) return null;
  const ran = durationMs === undefined ? undefined : formatRunTime(durationMs);
  return (
    <time
      dateTime={time.iso}
      title={ran ? `${time.full} (ran ${ran})` : time.full}
      data-testid="message-time"
      className={`shrink-0 text-2xs whitespace-nowrap text-description-muted select-none ${className ?? ""}`}
    >
      {time.short}
      {ran ? ` · ${ran}` : ""}
    </time>
  );
}
