import { ReactNode } from "react";
import { ToolTip } from "../../gui/Tooltip";

interface ToolbarButtonWithTooltipProps {
  onClick: () => void;
  children: ReactNode;
  tooltipContent: string;
  "data-testid"?: string;
}

export function ToolbarButtonWithTooltip({
  onClick,
  children,
  tooltipContent,
  "data-testid": testId,
}: ToolbarButtonWithTooltipProps) {
  return (
    <ToolTip place="top" content={tooltipContent}>
      <button
        type="button"
        aria-label={tooltipContent}
        onClick={(e) => {
          e.stopPropagation();
          onClick();
        }}
        data-testid={testId}
        className="hover:description-muted/30 flex cursor-pointer items-center justify-center rounded-sm border-none bg-transparent px-0.5 py-0.5 text-inherit select-none hover:opacity-80"
      >
        {children}
      </button>
    </ToolTip>
  );
}
