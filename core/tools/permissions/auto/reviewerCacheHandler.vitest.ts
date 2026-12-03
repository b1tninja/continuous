import { evaluateTerminalCommandSecurity } from "@continuedev/terminal-security";
import { describe, expect, it, vi } from "vitest";
import { autoReviewToolCall, type AutoReviewDeps } from "./handler";
import { AutoReviewSessions } from "./state";

const allow = JSON.stringify({ decision: "allow", reason: "Routine." });

function run(reviewer: Record<string, unknown>) {
  const chat = vi.fn(
    async (..._a: unknown[]) =>
      ({ role: "assistant", content: allow }) as unknown,
  );
  const deps = {
    tool: {
      group: "Built-In",
      evaluateToolCallPolicy: (base: any, args: Record<string, unknown>) =>
        evaluateTerminalCommandSecurity(base, args.command as string),
    },
    permissions: undefined,
    enabled: true,
    reviewer: { chat, ...reviewer },
    environment: {},
    sessions: new AutoReviewSessions(),
  } as unknown as AutoReviewDeps;
  return autoReviewToolCall(deps, {
    sessionId: "s",
    toolName: "run_terminal_command",
    basePolicy: "allowedWithPermission",
    parsedArgs: { command: "git status" },
    history: { userMessages: ["show git status"], toolCalls: [] },
    headless: false,
  }).then(() => chat.mock.calls[0]?.[2] as Record<string, unknown>);
}

describe("the reviewer's cache hint at the handler (U1, arm B)", () => {
  it("sends system-only caching to a model whose family and size allow it", async () => {
    const options = await run({
      model: "us.amazon.nova-2-lite-v1:0",
      providerName: "bedrock",
    });
    expect(options).toMatchObject({
      promptCaching: true,
      promptCacheSystemOnly: true,
    });
  });

  it("sends nothing extra when the model's own entry sets promptCaching", async () => {
    const options = await run({
      model: "us.amazon.nova-2-lite-v1:0",
      providerName: "bedrock",
      completionOptions: { promptCaching: false },
    });
    expect(options).not.toHaveProperty("promptCaching");
  });

  it("sends nothing extra to a model whose cache minimum the prompt does not reach", async () => {
    const options = await run({
      model: "us.anthropic.claude-haiku-4-5-20251001-v1:0",
      providerName: "bedrock",
    });
    expect(options).not.toHaveProperty("promptCaching");
  });

  it("sends nothing extra when the reviewer's model is not known", async () => {
    expect(await run({})).not.toHaveProperty("promptCaching");
  });
});
