import { formatTokens } from "core/llm/utils/sessionUsage";
import { useAppDispatch, useAppSelector } from "../../redux/hooks";
import { withSession } from "../../redux/sessions/scope";
import { selectSelectedChatModel } from "../../redux/slices/configSlice";
import {
  type CompactionRecoveryAction,
  recoverFromBlockedCompaction,
} from "../../redux/thunks/compactionRecovery";
import type { CompactionRecovery } from "../../util/compactionBlocked";
import { swallowKeyRepeat } from "../../util/compactionHold";
import { useModelConfigDialog } from "../ModelConfig/useModelConfigDialog";

const BUTTON =
  "min-h-6 cursor-pointer rounded border border-solid border-border bg-secondary px-2 py-0.5 text-xs text-secondary-foreground hover:bg-secondary-hover";

function ModelSettingsButton() {
  const model = useAppSelector(selectSelectedChatModel);
  const openModelConfig = useModelConfigDialog();
  if (!model) return null;
  return (
    <button
      type="button"
      className={BUTTON}
      onClick={() => openModelConfig(model)}
    >
      Model settings
    </button>
  );
}

/** The ways on under the notice that compaction could not make room. */
export function CompactionRecoveryActions({
  recovery,
}: {
  recovery: CompactionRecovery;
}) {
  const dispatch = useAppDispatch();
  const sessionId = useAppSelector((s) => s.session.id);

  const act = (action: CompactionRecoveryAction) => {
    void dispatch(
      withSession(
        sessionId,
        recoverFromBlockedCompaction({ action, recovery }),
      ),
    );
  };
  const clear = recovery.clear;

  return (
    <div
      role="group"
      aria-label="Ways to go on"
      onKeyDownCapture={swallowKeyRepeat}
      className="my-2 flex flex-wrap gap-2"
      data-testid="compaction-recovery"
    >
      <button type="button" className={BUTTON} onClick={() => act("compact")}>
        {recovery.compact === "retry"
          ? "Retry compaction"
          : "Compact and continue"}
      </button>
      {clear && (
        <button
          type="button"
          className={BUTTON}
          title="Sends the oldest tool results as one-line notes. They stay in this session, and Choose what to keep in the context meter puts them back."
          onClick={() => act("clear")}
        >
          {`Clear ${clear.count} old tool ${clear.count === 1 ? "result" : "results"} (${formatTokens(clear.tokens)} tokens)`}
        </button>
      )}
      <button
        type="button"
        className={BUTTON}
        title="Sends the request as it is. The oldest messages may be left out of it."
        onClick={() => act("continue")}
      >
        Continue without compacting
      </button>
      {recovery.settings && <ModelSettingsButton />}
    </div>
  );
}
