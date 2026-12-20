import { AnimatedEllipsis } from "../../../AnimatedEllipsis";

/**
 * One line that says what is going on. It truncates at the end instead of
 * wrapping, so it never pushes the button beside it; the whole text is in the
 * tooltip. It is not a live region: phase changes are announced separately
 * (useStreamActivity), so a screen reader does not hear every number.
 */
export function GeneratingIndicator({
  text = "Generating",
  hint,
  hintDetail,
  phase,
  testId,
}: {
  text?: string;
  /** A short note after the text, such as a silence; not an error */
  hint?: string;
  /** The note explained, in the tooltip */
  hintDetail?: string;
  phase?: string;
  testId?: string;
}) {
  const full = [text, hint && `(${hint})`, hintDetail]
    .filter(Boolean)
    .join(" ");
  return (
    <div
      className="flex min-w-0 flex-1 items-center text-description"
      data-testid={testId}
      data-phase={phase}
      title={full}
    >
      <span className="min-w-0 truncate text-xs">
        {/* A silence goes first, so a narrow line still shows it */}
        {hint && (
          <span data-testid="activity-hint">
            {`${hint.charAt(0).toUpperCase()}${hint.slice(1)} · `}
          </span>
        )}
        {text}
      </span>
      {/* The activity line's ticking numbers show it is alive; dots after
          a truncated line would read as more text */}
      {(!phase || phase === "generating") && (
        <AnimatedEllipsis aria-hidden="true" />
      )}
    </div>
  );
}
