/**
 * How a message's time reads in the chat: the time of day for today, with
 * the date for an older day, in the person's locale; `full` is the whole
 * date and time for the hover. Undefined for a missing or unusable time
 * (a session saved before times were kept).
 */
export function formatMessageTime(
  at: number | undefined,
  now: number = Date.now(),
  locale?: string,
): { short: string; full: string; iso: string } | undefined {
  if (at === undefined || !Number.isFinite(at) || at <= 0) return undefined;
  const date = new Date(at);
  const today = new Date(now);
  const sameDay =
    date.getFullYear() === today.getFullYear() &&
    date.getMonth() === today.getMonth() &&
    date.getDate() === today.getDate();
  const short = sameDay
    ? date.toLocaleTimeString(locale, { hour: "numeric", minute: "2-digit" })
    : date.toLocaleString(locale, {
        ...(date.getFullYear() === today.getFullYear()
          ? {}
          : { year: "numeric" }),
        month: "short",
        day: "numeric",
        hour: "numeric",
        minute: "2-digit",
      });
  const full = date.toLocaleString(locale, {
    dateStyle: "full",
    timeStyle: "medium",
  });
  return { short, full, iso: date.toISOString() };
}

/** A tool call's run time: "850 ms", "4.2 s", "2 m 5 s". */
export function formatRunTime(ms: number): string | undefined {
  if (!Number.isFinite(ms) || ms < 0) return undefined;
  if (ms < 1000) return `${Math.round(ms)} ms`;
  if (ms < 59_950) return `${(ms / 1000).toFixed(1)} s`;
  const whole = Math.round(ms / 1000);
  const minutes = Math.floor(whole / 60);
  const seconds = whole % 60;
  return seconds ? `${minutes} m ${seconds} s` : `${minutes} m`;
}
