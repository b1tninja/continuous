import { CheckIcon, ClipboardIcon } from "@heroicons/react/24/outline";
import useCopy from "../../../hooks/useCopy";
import { ToolTip } from "../../gui/Tooltip";
import HoverItem from "../../mainInput/InputToolbar/HoverItem";

interface CopyButtonProps {
  text: string;
}

export function CopyButton({ text }: CopyButtonProps) {
  const { copyText, copied } = useCopy(text);

  return (
    <ToolTip place="top" content="Copy Code">
      <HoverItem className="!p-0">
        <button
          type="button"
          aria-label={copied ? "Copied" : "Copy code"}
          className="flex min-h-6 min-w-6 cursor-pointer items-center justify-center border-none bg-transparent p-0 text-xs text-lightgray hover:brightness-125 focus-visible:outline focus-visible:outline-1 focus-visible:outline-border-focus"
          onClick={() => void copyText()}
        >
          <span className="flex items-center gap-1 transition-colors duration-200 hover:brightness-125">
            {copied ? (
              <CheckIcon
                className="h-3.5 w-3.5 text-green-500 hover:brightness-125"
                aria-hidden="true"
              />
            ) : (
              <ClipboardIcon
                className="h-3.5 w-3.5 hover:brightness-125"
                aria-hidden="true"
              />
            )}
          </span>
        </button>
      </HoverItem>
    </ToolTip>
  );
}
