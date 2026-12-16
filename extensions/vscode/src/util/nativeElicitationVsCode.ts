import * as vscode from "vscode";

import type { NativeElicitRequest } from "core/context/mcp/mcpElicitationNative";

import {
  runNativeElicitation,
  type NativeElicitAnswer,
  type NativeElicitUi,
} from "./nativeElicitation";

const LOOPBACK = new Set(["localhost", "127.0.0.1", "[::1]"]);

/** VS Code's own controls, tied to one question's cancellation token. */
export function createVsCodeElicitUi(
  token: vscode.CancellationToken,
): NativeElicitUi {
  return {
    async modal(message, detail, buttons) {
      return vscode.window.showWarningMessage(
        message,
        { modal: true, detail },
        ...buttons,
      );
    },
    pickOne(title, placeHolder, items) {
      return Promise.resolve(
        vscode.window.showQuickPick(
          items,
          { title, placeHolder, ignoreFocusOut: true },
          token,
        ),
      );
    },
    pickMany(title, placeHolder, items) {
      return Promise.resolve(
        vscode.window.showQuickPick(
          items,
          { title, placeHolder, ignoreFocusOut: true, canPickMany: true },
          token,
        ),
      ).then((picked) => (picked ? [...picked] : undefined));
    },
    input({ title, prompt, value, password, validate }) {
      return Promise.resolve(
        vscode.window.showInputBox(
          {
            title,
            prompt,
            value,
            password,
            ignoreFocusOut: true,
            validateInput: (text) => validate(text),
          },
          token,
        ),
      );
    },
    async resolveExternal(url) {
      const parsed = new URL(url);
      // A page on this machine, from a remote window, needs its forwarded address
      if (parsed.protocol === "http:" && LOOPBACK.has(parsed.hostname)) {
        return (await vscode.env.asExternalUri(vscode.Uri.parse(url))).toString(
          true,
        );
      }
      return url;
    },
    openExternal: (url) =>
      Promise.resolve(vscode.env.openExternal(vscode.Uri.parse(url))),
  };
}

/** The questions open in this window, so core can close one it no longer waits for. */
const open = new Map<string, vscode.CancellationTokenSource>();

export async function elicitNative(
  request: NativeElicitRequest,
): Promise<NativeElicitAnswer> {
  const source = new vscode.CancellationTokenSource();
  open.set(request.requestId, source);
  try {
    return await runNativeElicitation(
      createVsCodeElicitUi(source.token),
      request,
      () => source.token.isCancellationRequested,
    );
  } finally {
    open.delete(request.requestId);
    source.dispose();
  }
}

export function cancelNativeElicitation(requestId: string): void {
  open.get(requestId)?.cancel();
}
