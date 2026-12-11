import { describe, expect, it } from "vitest";
import type { ChatMessage } from "..";
import { compileChatMessages } from "../llm/countTokens";
import { summaryPinMessages } from "../llm/localPrewarm";
import { maskOldToolResults } from "./contextAgeing";
import { ENVIRONMENT_BLOCK_OPEN } from "./environmentPrompt";
import {
  carriedText,
  ENVIRONMENT_BLOCK_TAG,
  stubKeepingRuleNotes,
  trailingRuleNotes,
} from "./staticCarry";
import { isSummaryMessage, summaryMessageText } from "./summaryMessage";

const ENV = `${ENVIRONMENT_BLOCK_TAG}\nENV-SENTINEL\n</context>`;
const NOTE = '<rule name="py">\nPY-RULE-SENTINEL\n</rule>';
const NOTE2 = '<rule name="ts">\nTS-RULE-SENTINEL\n</rule>';
const CHANGE =
  '<context name="environment-update">\nCHANGE-SENTINEL\n</context>';
const date = (day: string) =>
  `<context name="environment-update">\nToday's date is now ${day} (the session started on 2026-11-01).\n</context>`;
const FILLER = "lorem ipsum dolor sit amet ".repeat(300);

describe("staticCarry", () => {
  it("names the environment block's tag as environmentPrompt does", () => {
    expect(ENVIRONMENT_BLOCK_TAG).toBe(ENVIRONMENT_BLOCK_OPEN);
  });

  it("finds the rule notes that end a message, and nothing before them", () => {
    const body = `file text\n\n<rule>\nquoted in the file\n</rule>\n\nmore text`;
    expect(trailingRuleNotes(`${body}\n\n${NOTE}\n\n${NOTE2}`)).toBe(
      `${NOTE}\n\n${NOTE2}`,
    );
    expect(trailingRuleNotes(body)).toBe("");
    expect(stubKeepingRuleNotes("[stub]", `${body}\n\n${NOTE}`)).toBe(
      `[stub]\n\n${NOTE}`,
    );
  });

  it("carries the environment, rule notes, changes and the last date only", () => {
    const text = carriedText([
      { role: "user", content: `${ENV}\n\nfirst` },
      { role: "tool", content: `out\n\n${NOTE}`, toolCallId: "c" },
      { role: "user", content: `second\n\n${CHANGE}\n\n${date("2026-11-02")}` },
      { role: "user", content: `third\n\n${date("2026-11-03")}` },
      { role: "user", content: '<context name="editor">\nOLD\n</context>' },
    ]);
    expect(text).toBe([ENV, NOTE, CHANGE, date("2026-11-03")].join("\n\n"));
    expect(carriedText([{ role: "user", content: ENV }], `x ${ENV}`)).toBe("");
  });
});

describe("a tool result masked or removed keeps its rule notes", () => {
  it("history ageing and Choose what to keep stub the body, not the rule", () => {
    const messages: ChatMessage[] = [
      {
        role: "assistant",
        content: "",
        toolCalls: [
          {
            id: "c1",
            type: "function",
            function: { name: "read_file", arguments: "{}" },
          },
        ],
      },
      { role: "tool", content: `${FILLER}\n\n${NOTE}`, toolCallId: "c1" },
    ];
    const out = maskOldToolResults(messages, { keepRecent: 0, minChars: 0 });
    const tool = out.messages[1] as { content: string };
    expect(tool.content).not.toContain("lorem");
    expect(tool.content.endsWith(`\n\n${NOTE}`)).toBe(true);
  });
});

describe("a summary led by the environment block is still the summary", () => {
  const summary: ChatMessage = {
    role: "user",
    content: `${ENV}\n\n${summaryMessageText("The work so far.")}`,
  };

  it("for the block drop and the pre-warm pin", () => {
    expect(isSummaryMessage(summary)).toBe(true);
    expect(
      summaryPinMessages([
        { role: "system", content: "s" },
        summary,
        { role: "user", content: "next" },
      ]),
    ).toBe(2);
  });

  it("a message that only quotes the prefix later is not", () => {
    expect(
      isSummaryMessage({
        role: "user",
        content: `hello\n\n${summaryMessageText("x")}`,
      }),
    ).toBe(false);
  });
});

describe("the block drop falls back to the first checkpoint", () => {
  const history = (): ChatMessage[] => {
    const out: ChatMessage[] = [
      { role: "system", content: "SYSTEM" },
      { role: "user", content: `${ENV}\n\nFIRST-REQUEST-SENTINEL` },
    ];
    for (let i = 0; i < 12; i++) {
      out.push({ role: "assistant", content: `answer ${i} ${FILLER}` });
      out.push({
        role: "user",
        content: i === 1 ? `request ${i}\n\n${CHANGE}\n\n${NOTE}` : `r ${i}`,
      });
    }
    return out;
  };
  const compile = (msgs: ChatMessage[]) =>
    compileChatMessages({
      modelName: "gpt-4",
      msgs,
      knownContextLength: 8_000,
      maxTokens: 500,
      supportsImages: false,
    });

  it("keeps a short first request with its environment, and carries the rest", () => {
    const { compiledChatMessages, didPrune } = compile(history());
    expect(didPrune).toBe(true);
    const first = compiledChatMessages[1].content as string;
    expect(first.startsWith(`${ENV}\n\nFIRST-REQUEST-SENTINEL`)).toBe(true);
    expect(first).toContain(CHANGE);
    expect(first).toContain(NOTE);
    expect(JSON.stringify(compiledChatMessages)).not.toContain("request 1\\n");
  });

  it("drops a long first request but carries its environment block", () => {
    const msgs = history();
    msgs[1] = { role: "user", content: `${ENV}\n\n${FILLER.repeat(3)}` };
    const { compiledChatMessages } = compile(msgs);
    const head = compiledChatMessages[1].content as string;
    expect(head.startsWith(ENV)).toBe(true);
    expect(head).not.toContain("lorem");
    expect(head).toContain(NOTE);
  });

  it("puts what it carries on the first kept message, never a second user message beside it", () => {
    // Every window: the cut falls before an answer or before a request
    for (const window of [7_000, 7_500, 8_000, 8_500, 9_000]) {
      const msgs = history();
      msgs[1] = { role: "user", content: `${ENV}\n\n${FILLER.repeat(3)}` };
      const { compiledChatMessages } = compileChatMessages({
        modelName: "gpt-4",
        msgs,
        knownContextLength: window,
        maxTokens: 500,
        supportsImages: false,
      });
      const roles = compiledChatMessages.map((m) => m.role);
      const twice = roles.findIndex(
        (r, i) => r === "user" && roles[i + 1] === "user",
      );
      expect({ window, twice }).toEqual({ window, twice: -1 });
      expect(String(compiledChatMessages[1].content).startsWith(ENV)).toBe(
        true,
      );
    }
  });

  it("does not change a request that fits", () => {
    const msgs = history().slice(0, 4);
    const { compiledChatMessages, didPrune } = compile(msgs);
    expect(didPrune).toBe(false);
    expect(compiledChatMessages).toEqual(msgs);
  });
});
