import { ChevronDownIcon } from "@heroicons/react/24/outline";
import { useKeptOpenState } from "../../../hooks/useKeptOpenState";

interface CollapsibleContainerProps {
  children: React.ReactNode;
  maxHeight?: string;
  className?: string;
  collapsible?: boolean;
  /** Names this container within its transcript row, so its state is kept. */
  keptAs?: string;
}

export function CollapsibleContainer({
  children,
  maxHeight = "max-h-40",
  className = "",
  collapsible = false,
  keptAs,
}: CollapsibleContainerProps) {
  const [isExpanded, setIsExpanded] = useKeptOpenState(keptAs, false);

  // If not collapsible, just render children without any collapsible behavior
  if (!collapsible) {
    return <div className={className}>{children}</div>;
  }

  return (
    <div className={`relative ${className}`}>
      <div className={`overflow-hidden ${isExpanded ? "" : maxHeight}`}>
        {children}
      </div>

      {!isExpanded && (
        <div className="absolute right-0 bottom-0 left-0 h-12 bg-gradient-to-t from-editor to-transparent">
          <button
            type="button"
            aria-label="Expand to show full content"
            aria-expanded={false}
            onClick={() => setIsExpanded(true)}
            className="group flex h-full w-full cursor-pointer items-end justify-center border-none bg-transparent p-0 pb-2"
          >
            <span title="Expand to show full content">
              <ChevronDownIcon className="h-4 w-4 text-lightgray group-hover:text-foreground" />
            </span>
          </button>
        </div>
      )}

      {isExpanded && (
        <button
          type="button"
          aria-label="Collapse to compact view"
          aria-expanded={true}
          onClick={() => setIsExpanded(false)}
          className="group mt-2 flex w-full cursor-pointer justify-center border-none bg-transparent p-0"
        >
          <span title="Collapse to compact view">
            <ChevronDownIcon className="h-4 w-4 rotate-180 text-lightgray group-hover:text-foreground" />
          </span>
        </button>
      )}
    </div>
  );
}
