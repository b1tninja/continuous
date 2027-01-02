import { ClipboardDocumentIcon, KeyIcon } from "@heroicons/react/24/outline";
import type { MCPServerStatus } from "core";
import type {
  McpWizardListing,
  McpWizardScopesResponse,
} from "core/config/mcpWizard/protocolHandlers";
import { useContext, useRef, useState } from "react";
import { IdeMessengerContext } from "../../../context/IdeMessenger";
import { isJetBrains } from "../../../util";
import { writeClipboardText } from "../../../util/copyAsMarkdown";
import { McpCardMenuItem } from "./McpCardMenu";
import {
  copiedJsonText,
  isSameSource,
  moveSecretsQuestion,
  moveSecretsResult,
  plaintextHint,
  secretsToMove,
} from "./mcpSavedActionText";

/*
  "Copy as JSON" and "Move to secrets…" in a saved server's menu. The state
  lives with the card, since the menu is gone once an item is chosen.
*/

export interface McpSavedActions {
  canCopy: boolean;
  canMove: boolean;
  hint: string;
  note?: { tone: "info" | "error"; text: string };
  copy: () => void;
  move: () => void;
}

const errorText = (e: unknown) => (e instanceof Error ? e.message : String(e));

export function useMcpSavedActions({
  server,
  saved,
  scopes,
  confirm,
  onChanged,
}: {
  server: MCPServerStatus;
  saved?: McpWizardListing;
  scopes?: McpWizardScopesResponse;
  confirm: (
    title: string,
    text: string,
    confirmText: string,
    onConfirm: () => void,
  ) => void;
  onChanged: (message: string, tone: "ok" | "error") => void;
}): McpSavedActions {
  const ideMessenger = useContext(IdeMessengerContext);
  const [note, setNote] = useState<McpSavedActions["note"]>();
  const moving = useRef(false);

  const sites = secretsToMove(server, saved, scopes);
  const target = saved && {
    name: saved.name,
    scope: saved.scope,
    ...(saved.folder ? { folder: saved.folder } : {}),
  };

  const copy = async () => {
    if (!saved || !target) return;
    const fail = (why: string) =>
      setNote({ tone: "error", text: `Could not copy ${saved.name}: ${why}` });
    try {
      const res = await ideMessenger.request("mcp/exportJson", target);
      if (res.status !== "success") return fail(String(res.error ?? ""));
      if (!res.content.ok) return fail(res.content.error);
      const ok = await writeClipboardText(res.content.json, {
        jetBrains: isJetBrains(),
        post: (text) => ideMessenger.post("copyText", { text }),
      });
      if (!ok) return fail("the clipboard is blocked.");
      setNote({ tone: "info", text: copiedJsonText(saved.name, res.content) });
    } catch (e) {
      fail(errorText(e));
    }
  };

  const runMove = async () => {
    if (!target || moving.current) return;
    moving.current = true;
    try {
      const res = await ideMessenger.request("mcp/moveToSecrets", {
        target,
        consent: true,
        approved: sites,
      });
      if (res.status !== "success") {
        onChanged(
          String(res.error ?? "Could not move the credentials."),
          "error",
        );
      } else if (!res.content.ok) {
        onChanged(res.content.error, "error");
      } else {
        onChanged(
          moveSecretsResult(res.content, scopes, target.scope),
          res.content.warnings.length ? "error" : "ok",
        );
      }
    } catch (e) {
      onChanged(`Could not move the credentials: ${errorText(e)}`, "error");
    } finally {
      moving.current = false;
    }
  };

  return {
    canCopy: !!saved && isSameSource(server, saved, scopes),
    canMove: sites.length > 0,
    hint: sites.length ? plaintextHint(sites.length) : "",
    note,
    copy: () => void copy(),
    move: () => {
      if (!saved || !sites.length || moving.current) return;
      confirm(
        "Move to secrets",
        moveSecretsQuestion(saved, sites, scopes),
        "Move to secrets",
        () => void runMove(),
      );
    },
  };
}

export function McpSavedActionItems({ actions }: { actions: McpSavedActions }) {
  return (
    <>
      {actions.canCopy && (
        <McpCardMenuItem onSelect={actions.copy}>
          <ClipboardDocumentIcon className="h-3.5 w-3.5 shrink-0" /> Copy as
          JSON
        </McpCardMenuItem>
      )}
      {actions.canMove && (
        <McpCardMenuItem onSelect={actions.move}>
          <KeyIcon className="h-3.5 w-3.5 shrink-0" /> Move to secrets…
        </McpCardMenuItem>
      )}
    </>
  );
}

export function McpSavedActionNotes({ actions }: { actions: McpSavedActions }) {
  const { note, hint } = actions;
  return (
    <>
      {note && (
        <div
          role={note.tone === "error" ? "alert" : "status"}
          data-testid="mcp-copy-note"
          className={`mx-2 my-1 text-xs break-words ${note.tone === "error" ? "text-error" : "text-description"}`}
        >
          {note.text}
        </div>
      )}
      {hint && (
        <div
          className="mx-2 my-1 text-xs break-words text-description"
          data-testid="mcp-plaintext-hint"
        >
          {hint}
        </div>
      )}
    </>
  );
}
