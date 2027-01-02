import { BarsArrowUpIcon } from "@heroicons/react/24/outline";
import { chatMessageIsEmpty } from "core/llm/messages";
import { findLastIndex } from "core/util/findLast";
import { useMemo } from "react";
import { useMainEditor } from "../../../components/mainInput/TipTapEditor";
import { ToolbarButtonWithTooltip } from "../../../components/StyledMarkdownPreview/StepContainerPreToolbar/ToolbarButtonWithTooltip";
import { useAppDispatch, useAppSelector } from "../../../redux/hooks";
import { truncateHistoryToMessage } from "../../../redux/slices/sessionSlice";
import {
  afterLoadingHistory,
  cutNeedsHistory,
} from "../../../redux/thunks/unloadedHistory";
import { hasUnloaded } from "core/util/unloadedHistory";

export function ToolTruncateHistoryIcon({
  historyIndex,
}: {
  historyIndex: number;
}) {
  const isStreaming = useAppSelector((state) => state.session.isStreaming);
  const history = useAppSelector((state) => state.session.history);
  const lastMessageIndex = useMemo(() => {
    return findLastIndex(history, (item) => !chatMessageIsEmpty(item.message));
  }, [history]);
  const dispatch = useAppDispatch();
  const { mainEditor } = useMainEditor();

  if (historyIndex === lastMessageIndex) {
    // filler so doesn't jump in
    return <div className="h-3 w-3" />;
  }

  return (
    <ToolbarButtonWithTooltip
      tooltipContent={isStreaming ? "" : "Trim chat to this message"}
      onClick={() => {
        if (isStreaming) {
          return;
        }
        const trim = truncateHistoryToMessage({
          index: historyIndex,
        });
        if (hasUnloaded(history)) {
          // Messages left on disk that the cut brings back are read first
          void Promise.resolve(
            dispatch(
              afterLoadingHistory(
                (state) => cutNeedsHistory(state, historyIndex),
                (d) => d(trim),
              ),
            ),
          ).then((done) => {
            if (done) mainEditor?.commands.focus();
          });
          return;
        }
        dispatch(trim);
        mainEditor?.commands.focus();
      }}
    >
      <BarsArrowUpIcon
        className={`h-3 w-3 shrink-0 opacity-60 ${isStreaming ? "cursor-not-allowed" : ""}`}
      />
    </ToolbarButtonWithTooltip>
  );
}
