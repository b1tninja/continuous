import { createAsyncThunk, unwrapResult } from "@reduxjs/toolkit";
import {
  dropTrailingEmptyAssistant,
  setInlineErrorMessage,
} from "../slices/sessionSlice";
import { ThunkApiType } from "../store";
import { streamNormalInput } from "./streamNormalInput";
import { streamThunkWrapper } from "./streamThunkWrapper";

/**
 * Retry on the notice that a turn ended with no reply and no tool call: the
 * empty reply is dropped and the same request goes out again, as the one
 * automatic retry after a tool result does (streamNormalInput, emptyRetry).
 * The conversation is not rewritten, so a local server's prompt cache reads
 * it as the same prompt.
 */
export const retryEmptyReply = createAsyncThunk<void, void, ThunkApiType>(
  "chat/retryEmptyReply",
  async (_, { dispatch, getState }) => {
    if (getState().session.isStreaming) return;
    dispatch(dropTrailingEmptyAssistant());
    dispatch(setInlineErrorMessage(undefined));
    await dispatch(
      streamThunkWrapper(async () => {
        unwrapResult(await dispatch(streamNormalInput({ emptyRetry: true })));
      }),
    );
  },
);
