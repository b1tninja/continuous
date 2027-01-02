import type { CompactionRecovery } from "./compactionBlocked";

/** The notice under the transcript (components/mainInput/InlineErrorMessage). */
export type InlineErrorMessageType =
  | "out-of-context"
  | {
      kind: "out-of-context";
      detail: string;
      /** The turn ended with no reply and asking again can help: show Retry. */
      retry?: boolean;
      /** Compaction could not make room: the ways on to offer. */
      compaction?: CompactionRecovery;
    };
