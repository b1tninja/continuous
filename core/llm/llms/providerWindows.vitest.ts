import { afterEach, describe, expect, it, vi } from "vitest";

import { BaseLLM } from "../index.js";
import Cerebras from "./Cerebras.js";
import CometAPI from "./CometAPI.js";
import HuggingFaceTGI from "./HuggingFaceTGI.js";
import Vllm from "./Vllm.js";

/** Answer the constructor's request to the server with this JSON body. */
function serverSays(body: unknown) {
  return vi
    .spyOn(BaseLLM.prototype, "fetch")
    .mockResolvedValue(
      new Response(JSON.stringify(body), { status: 200 }) as any,
    );
}

/** Let the constructor's fetch promise chain finish. */
async function settled() {
  for (let i = 0; i < 5; i++) await new Promise((r) => setTimeout(r, 0));
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("vLLM's window from /models", () => {
  const options = {
    model: "served-model",
    apiBase: "http://localhost:8000/v1/",
    isFromAutoDetect: true,
  };

  it("is taken when the server reports max_model_len", async () => {
    serverSays({ data: [{ id: "served-model", max_model_len: 16384 }] });
    const llm = new Vllm(options);
    await settled();
    expect(llm.contextLength).toBe(16384);
    expect(llm.contextLengthSource).toBe("provider");
  });

  it("is left alone when the field is missing: NaN is not a window", async () => {
    serverSays({ data: [{ id: "served-model" }] });
    const llm = new Vllm(options);
    const before = llm.contextLength;
    const source = llm.contextLengthSource;
    await settled();
    expect(llm.contextLength).toBe(before);
    expect(Number.isFinite(llm.contextLength)).toBe(true);
    expect(llm.contextLengthSource).toBe(source);
  });

  it("is left alone when the server reports zero", async () => {
    serverSays({ data: [{ id: "served-model", max_model_len: 0 }] });
    const llm = new Vllm(options);
    const before = llm.contextLength;
    await settled();
    expect(llm.contextLength).toBe(before);
  });
});

describe("Hugging Face TGI's window from /info", () => {
  const options = { model: "tgi", apiBase: "http://localhost:8080/" };

  it("is taken when the server reports max_input_length", async () => {
    serverSays({ model_id: "served", max_input_length: 4096 });
    const llm = new HuggingFaceTGI(options);
    await settled();
    expect(llm.contextLength).toBe(4096);
    expect(llm.contextLengthSource).toBe("provider");
  });

  it("is left alone when the field is missing", async () => {
    serverSays({ model_id: "served" });
    const llm = new HuggingFaceTGI(options);
    const before = llm.contextLength;
    const source = llm.contextLengthSource;
    await settled();
    expect(llm.model).toBe("served");
    expect(llm.contextLength).toBe(before);
    expect(Number.isFinite(llm.contextLength)).toBe(true);
    expect(llm.contextLengthSource).toBe(source);
  });

  it("does not replace a context length the person configured", async () => {
    serverSays({ model_id: "served", max_input_length: 4096 });
    const llm = new HuggingFaceTGI({ ...options, contextLength: 2048 });
    await settled();
    expect(llm.contextLength).toBe(2048);
    expect(llm.contextLengthSource).toBe("config");
  });
});

describe("Cerebras's window", () => {
  it("is the published one for the models the class knows", () => {
    const free = new Cerebras({ model: "qwen-3-coder-480b-free" });
    expect(free.contextLength).toBe(64000);
    expect(free.contextLengthSource).toBe("published");
    const paid = new Cerebras({ model: "qwen-3-coder-480b" });
    expect(paid.contextLength).toBe(128000);
    expect(paid.contextLengthSource).toBe("published");
  });

  it("is the person's when they configured one", () => {
    const llm = new Cerebras({
      model: "qwen-3-coder-480b",
      contextLength: 32000,
    });
    expect(llm.contextLength).toBe(32000);
    expect(llm.contextLengthSource).toBe("config");
  });
});

describe("CometAPI's window", () => {
  it("is the published one for a model llm-info lists", () => {
    const llm = new CometAPI({ model: "gpt-5-mini" });
    expect(llm.contextLength).toBe(128000);
    expect(llm.contextLengthSource).toBe("published");
  });

  it("is the person's when they configured one", () => {
    const llm = new CometAPI({ model: "gpt-5-mini", contextLength: 50000 });
    expect(llm.contextLength).toBe(50000);
    expect(llm.contextLengthSource).toBe("config");
  });
});
