import fs from "fs";
import os from "os";
import path from "path";

import type { ChatHistoryItem } from "core/index.js";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import {
  createSession,
  forkIntoNewSession,
  getCurrentSession,
  loadSession,
  saveSession,
  setResumeSessionId,
  startNewSession,
  trackSessionUsage,
} from "../session.js";

import { setActiveRunBudget, startRunLimits } from "./runLimits.js";

// $3 per million input tokens
const MODEL = { provider: "anthropic", model: "claude-sonnet-4-6" };
const HISTORY: ChatHistoryItem[] = [
  { message: { role: "user", content: "earlier" }, contextItems: [] },
];

const spend = (input: number) =>
  trackSessionUsage(
    0,
    { promptTokens: input, completionTokens: 0 },
    MODEL.provider,
    MODEL.model,
  );

describe("--max-budget-usd and the session the run uses", () => {
  let home: string;
  let warnings: string[];
  const start = (usd: number) =>
    startRunLimits({ maxBudgetUsd: usd }, MODEL, {
      homeDir: home,
      warn: (m) => warnings.push(m),
    })!;

  beforeEach(() => {
    home = fs.mkdtempSync(path.join(os.tmpdir(), "runspend-"));
    warnings = [];
    startNewSession();
  });
  afterEach(() => {
    setActiveRunBudget(undefined);
    setResumeSessionId(undefined);
    fs.rmSync(home, { recursive: true, force: true });
  });

  it("checks the first request of a session created after the limits, as cn serve does", () => {
    const budget = start(0.5);
    createSession([]);
    expect(budget.spentUsd).toBe(0);
    // A million input tokens would cost $3
    expect(budget.beforeCall(1_000_000)).toMatchObject({
      reason: "budget",
      phase: "before-call",
    });
    expect(warnings).toEqual([]);
  });

  it("counts what that session then spends", () => {
    const budget = start(2);
    createSession([]);
    expect(budget.beforeCall(1000)).toBeUndefined();
    spend(1_000_000);
    expect(budget.afterCall(10)).toMatchObject({
      reason: "budget",
      phase: "after-call",
    });
    expect(warnings).toEqual([]);
  });

  it("does not count spend restored by --resume", () => {
    const saved = createSession(HISTORY);
    spend(5_000_000);
    saveSession();
    startNewSession();
    const budget = start(2);
    setResumeSessionId(saved.sessionId);
    expect(loadSession()?.sessionId).toBe(saved.sessionId);
    expect(getCurrentSession().usage?.promptTokens).toBe(5_000_000);
    expect(budget.spentUsd).toBe(0);
    expect(budget.beforeCall(1000)).toBeUndefined();
    spend(500_000);
    expect(budget.spentUsd).toBeCloseTo(1.5, 6);
  });

  it("holds on a fork", () => {
    const parent = createSession(HISTORY);
    spend(5_000_000);
    const budget = start(2);
    forkIntoNewSession(parent);
    expect(budget.spentUsd).toBe(0);
    expect(budget.beforeCall(1000)).toBeUndefined();
    spend(1_000_000);
    expect(budget.afterCall(10)?.reason).toBe("budget");
    expect(warnings).toEqual([]);
  });

  it("keeps counting across a change of session", () => {
    const budget = start(5);
    spend(500_000);
    startNewSession();
    spend(500_000);
    expect(budget.spentUsd).toBeCloseTo(3, 6);
  });

  it("still says when a model used in the run has no price", () => {
    const budget = start(5);
    createSession([]);
    trackSessionUsage(
      0,
      { promptTokens: 100, completionTokens: 0 },
      "ollama",
      "llama3",
    );
    expect(budget.spentUsd).toBe("unknown");
    budget.afterCall(10);
    expect(warnings).toHaveLength(1);
  });
});
