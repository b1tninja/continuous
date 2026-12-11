import type { ModelConfig } from "@continuedev/config-yaml";
import type { ChatHistoryItem } from "core/index.js";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { summaryItem } from "../compaction.js";
import {
  ensureSessionEnvironment,
  resetEnvironmentContextBlock,
} from "../environmentContext.js";
import { getCurrentSession, startNewSession } from "../session.js";

import { buildChatRequestBody } from "./requestBody.js";
import { sentHistory } from "./sentHistory.js";

const user = (content: string): ChatHistoryItem => ({
  message: { role: "user", content },
  contextItems: [],
});
const assistant = (content: string): ChatHistoryItem => ({
  message: { role: "assistant", content },
  contextItems: [],
});
const model = (provider: string) =>
  ({ name: "m", provider, model: "m" }) as ModelConfig;

const notice = (userTurn: number, text: string) => ({
  userTurn,
  localDay: "2026-11-12",
  text,
  kind: "change" as const,
});

/** u0 a0 u1 a1 [summary] u2 a2 u3: the tail opens with the person's turn */
const history = (): ChatHistoryItem[] => [
  user("u0"),
  assistant("a0"),
  user("u1"),
  assistant("a1"),
  summaryItem("SUMMARY", 5),
  user("u2"),
  assistant("a2"),
  user("u3"),
];

describe("the notices after a compaction, on a provider that wants turns to alternate", () => {
  beforeEach(async () => {
    startNewSession();
    await ensureSessionEnvironment();
    Object.assign(getCurrentSession().environment!, {
      notices: [notice(2, "NOTICE-U2"), notice(3, "NOTICE-U3")],
    });
  });
  afterEach(() => resetEnvironmentContextBlock());

  it.each(["vllm", "openai"])(
    "%s: each notice stays on its message, the newest included",
    (provider) => {
      const sent = sentHistory(history());
      const body: any = buildChatRequestBody({
        model: model(provider),
        chatHistory: sent.history,
        systemMessage: "sys",
        userTurnBase: sent.userTurnBase,
      });
      const users = body.messages
        .filter((m: any) => m.role === "user")
        .map((m: any) => JSON.stringify(m.content));
      const withU2 = users.find((t: string) => t.includes("u2"));
      const withU3 = users.find((t: string) => t.includes("u3"));
      expect(withU2).toContain("NOTICE-U2");
      expect(withU2).not.toContain("NOTICE-U3");
      expect(withU3).toContain("NOTICE-U3");
    },
  );
});
