import { describe, expect, it } from "vitest";

import { limitsFromModelsBody } from "../util/listedModelLimits";
import props from "./__fixtures__/basalt/props-2026-12-10.json";
import models from "./__fixtures__/basalt/v1-models-2026-12-10.json";
import status from "./__fixtures__/basalt/v1-status-2026-12-10.json";
import { parseContextOverflow } from "./contextOverflow";
import { usableLearnedFacts } from "./learnedLimits";
import {
  BASALT_REASONING_EFFORTS,
  capsFromProps,
  contextLengthOf,
  isBasaltProps,
  listOpenAICompatibleModels,
  serverConcurrency,
} from "./localServers";

const BASE = "http://127.0.0.1:8088/v1/";
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status });

/** Basalt's answers, as served on 2026-12-10 (build 0.6.2). */
const basaltFetch = (async (input: string | URL) => {
  const path = new URL(String(input)).pathname;
  if (path === "/v1/models") return json(models);
  if (path === "/props") return json(props);
  if (path === "/v1/status") return json(status);
  return json({ error: "not found" }, 404);
}) as typeof fetch;

describe("Basalt", () => {
  it("its /v1/models window is read as the runtime window", () => {
    expect(limitsFromModelsBody(models, "qwen4-35b-a3b")).toEqual({
      contextLength: 1_048_576,
      field: "meta.n_ctx",
      kind: "loaded",
    });
    expect(
      usableLearnedFacts(limitsFromModelsBody(models, "qwen4-35b-a3b")),
    ).toEqual({ contextLength: 1_048_576 });
    expect(contextLengthOf(models.data[0])).toBe(1_048_576);
  });

  it("is told apart by its /props, and is not taken for Strata", () => {
    expect(isBasaltProps(props)).toBe(true);
    expect(isBasaltProps({ build_info: "b6500-abc" })).toBe(false);
    expect(isBasaltProps(undefined)).toBe(false);
  });

  it("offers the efforts it accepts when its template takes one", () => {
    const caps = capsFromProps(props);
    expect(caps).toMatchObject({
      tools: true,
      images: false,
      contextLength: 1_048_576,
      llamaCppStyle: true,
      basalt: true,
    });
    expect(caps.reasoningEfforts).toEqual(BASALT_REASONING_EFFORTS);
  });

  it("prefers a levels list when the server sends one", () => {
    const withLevels = {
      ...props,
      chat_template_caps: {
        ...props.chat_template_caps,
        reasoning_effort_levels: ["low", "high"],
      },
    };
    expect(capsFromProps(withLevels).reasoningEfforts).toEqual(["low", "high"]);
  });

  it("a llama.cpp template with the flag and no list offers none", () => {
    expect(
      capsFromProps({
        build_info: "b6500-abc",
        chat_template_caps: { supports_reasoning_effort: true },
      }).reasoningEfforts,
    ).toBeUndefined();
  });

  it("is listed with its window, abilities and name", async () => {
    const listed = await listOpenAICompatibleModels(
      BASE,
      undefined,
      basaltFetch,
    );
    expect(listed).toEqual([
      expect.objectContaining({
        name: "qwen4-35b-a3b",
        contextLength: 1_048_576,
        supportsTools: true,
        reasoningEfforts: BASALT_REASONING_EFFORTS,
        server: "Basalt",
      }),
    ]);
    expect(listed[0].supportsImages).toBeUndefined();
  });

  it("reports how many requests it serves at once", async () => {
    await expect(serverConcurrency(BASE, undefined, basaltFetch)).resolves.toBe(
      64,
    );
  });

  it("its overflow refusals give the prompt and the window", () => {
    expect(
      parseContextOverflow(
        "request exceeds the context window: prompt (70201 tokens) leaves no room to answer in the context (65536); requests are never truncated",
      ),
    ).toEqual({ actualTokens: 70_201, maxTokens: 65_536 });
    expect(
      parseContextOverflow(
        "request exceeds the context window: prompt (60000 tokens) + max tokens (8192) exceeds the context (65536); requests are never truncated. Send a smaller max_tokens (at most 5528 here)",
      ),
    ).toEqual({ actualTokens: 60_000, maxTokens: 65_536 });
  });
});

describe("llama.cpp overflow refusals", () => {
  it("give the prompt and the window from the message", () => {
    expect(
      parseContextOverflow(
        "request (70201 tokens) exceeds the available context size (65536 tokens), try increasing it",
      ),
    ).toEqual({ actualTokens: 70_201, maxTokens: 65_536 });
  });

  it("give them from the error body's fields", () => {
    expect(
      parseContextOverflow(
        'HTTP 400 Bad Request: {"error":{"code":400,"type":"exceed_context_size_error","message":"too big","n_prompt_tokens":9000,"n_ctx":8192}}',
      ),
    ).toEqual({ actualTokens: 9000, maxTokens: 8192 });
    expect(
      parseContextOverflow('{"n_ctx":8192,"n_prompt_tokens":9000}'),
    ).toEqual({ actualTokens: 9000, maxTokens: 8192 });
  });
});
