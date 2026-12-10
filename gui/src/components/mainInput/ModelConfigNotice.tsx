import type { ConfigCheck } from "core/llm/configChecks";
import { useState, useSyncExternalStore } from "react";
import { useAppSelector } from "../../redux/hooks";
import { selectSelectedChatModel } from "../../redux/slices/configSlice";
import {
  clearSymptom,
  currentSymptom,
  subscribeSymptoms,
} from "../../util/observedSymptoms";
import { NoticeBar } from "./NoticeBar";

const STORAGE_KEY = "modelConfigChecksDismissed";
const MAX_REMEMBERED = 200;

/** The ids dismissed in this webview's storage, newest last. */
function dismissedIds(): string[] {
  try {
    const raw = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "[]");
    return Array.isArray(raw)
      ? raw.filter((id): id is string => typeof id === "string")
      : [];
  } catch {
    return [];
  }
}

function rememberDismissed(id: string): void {
  try {
    const ids = [...dismissedIds().filter((d) => d !== id), id].slice(
      -MAX_REMEMBERED,
    );
    localStorage.setItem(STORAGE_KEY, JSON.stringify(ids));
  } catch {
    // advisory: the line comes back next time
  }
}

/** The check to show for a model: the most severe one not dismissed. */
export function checkToShow(
  checks: ConfigCheck[] | undefined,
  dismissed: readonly string[],
): ConfigCheck | undefined {
  return checks?.find((c) => !dismissed.includes(c.id));
}

/** For tests. */
export function resetModelConfigNoticeForTests(): void {
  try {
    localStorage.removeItem(STORAGE_KEY);
  } catch {
    // nothing stored
  }
}

/**
 * One line above the input when the selected model's settings disagree with
 * what its local server reports (core/llm/configChecks.ts) or with what it
 * was seen to do (util/observedSymptoms.ts): a window larger than the
 * server's, a maxTokens that cuts replies short, a capability the server does
 * not have. Once per change: a dismissed line comes back only when one of the
 * values it names changes. The config is never edited here.
 */
export function ModelConfigNotice() {
  const model = useAppSelector(selectSelectedChatModel);
  const [dismissed, setDismissed] = useState(dismissedIds);
  const symptom = useSyncExternalStore(subscribeSymptoms, currentSymptom);
  const check = checkToShow(model?.configChecks, dismissed);
  const seen = symptom && symptom.model === model?.title ? symptom : undefined;
  const shown = seen ?? check;
  if (!shown) return null;
  return (
    <NoticeBar
      testId="model-config-notice"
      onDismiss={() => {
        if (seen) {
          clearSymptom();
          return;
        }
        rememberDismissed(shown.id);
        setDismissed(dismissedIds());
      }}
    >
      <span
        className={
          !seen && check?.severity === "error" ? "text-warning" : undefined
        }
      >
        {`${model?.title ?? "This model"}: ${shown.text}`}
      </span>
    </NoticeBar>
  );
}
