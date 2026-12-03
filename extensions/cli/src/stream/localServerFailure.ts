import { localServerError } from "core/llm/localServerError.js";

/** The fields of a model that say where its server is. */
interface ModelAddress {
  provider?: string;
  apiBase?: string;
}

/**
 * Throws the editor's sentence when the request never reached a model server
 * on this machine or the local network: "Could not reach Ollama at
 * localhost:11434. The connection was refused. ...", naming the host and port
 * and what to check (core/llm/localServerError.ts). Does nothing for any other
 * error, for a model on a remote host, and for a connection lost in the
 * middle of a reply. The original error stays on the thrown one as `cause`.
 */
export function throwIfLocalServerUnreachable(
  error: unknown,
  model: ModelAddress,
): void {
  const failure = localServerError(error, {
    provider: model.provider,
    apiBase: model.apiBase,
  });
  if (failure) throw failure;
}
