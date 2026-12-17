import type { NativeElicitRequest } from "../context/mcp/mcpElicitationNative.js";
import { ToCoreFromIdeOrWebviewProtocol } from "./core.js";
import { ToIdeFromWebviewOrCoreProtocol } from "./ide.js";

export type ToIdeFromCoreProtocol = ToIdeFromWebviewOrCoreProtocol & {
  /**
   * An MCP server's question, put to the person with the host's own controls
   * (VS Code: a modal, quick picks, input boxes). Core only: a webview cannot
   * send it, so nothing the chat renders can answer for the person.
   * See core/context/mcp/mcpElicitationNative.ts.
   */
  elicitNative: [NativeElicitRequest, unknown];
  "elicitNative/cancel": [{ requestId: string }, void];
  /**
   * `exec` on the host with no policy decision: for core's own callers
   * (IDE.subprocess). The webview renders what models and web pages wrote, so
   * it may not send this; the editors refuse it from the panel.
   */
  subprocess: [{ command: string; cwd?: string }, [string, string]];
};
export type ToCoreFromIdeProtocol = ToCoreFromIdeOrWebviewProtocol;
