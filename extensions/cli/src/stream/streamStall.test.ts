import {
  isStreamStalled,
  STALL_AFTER_FIRST_CHUNK_LOCAL_MS,
  STALL_AFTER_FIRST_CHUNK_MS,
  STALL_BEFORE_FIRST_CHUNK_LOCAL_MS,
  STALL_BEFORE_FIRST_CHUNK_MS,
  StreamStalledError,
} from "core/llm/streamDeadline.js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  modelIsLocal,
  STALL_FIRST_CHUNK_FACTOR,
  stallMessage,
  stallFailure,
  stallSecondsSetting,
  throwIfStalled,
  STREAM_STALL_ENV,
  streamStallLimitMs,
  withStallDeadline,
} from "./streamStall.js";

vi.mock("../util/logger.js", () => ({
  logger: { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

/** A stream that sends `chunks` and then stays open without sending. */
function silentAfter<T>(chunks: T[], signal?: AbortSignal): AsyncGenerator<T> {
  return (async function* () {
    for (const chunk of chunks) yield chunk;
    // Like a real request, it only ends when it is aborted
    await new Promise<void>((_, reject) => {
      signal?.addEventListener("abort", () =>
        reject(new Error("Request aborted")),
      );
    });
  })();
}

/** Reads the stream as processStreamingResponse does, keeping what arrived. */
async function readAll<T>(
  stream: AsyncIterable<T>,
): Promise<{ chunks: T[]; error?: unknown }> {
  const chunks: T[] = [];
  try {
    for await (const chunk of stream) chunks.push(chunk);
  } catch (error) {
    return { chunks, error };
  }
  return { chunks };
}

describe("modelIsLocal", () => {
  it("is true for an address on this machine or the local network", () => {
    for (const apiBase of [
      "http://localhost:8080/v1/",
      "http://127.0.0.1:11434",
      "http://[::1]:1234/v1",
      "http://192.168.1.20:8000/v1",
    ]) {
      expect(modelIsLocal({ provider: "openai", apiBase })).toBe(true);
    }
  });

  it("is false for an address elsewhere, whatever the provider", () => {
    expect(
      modelIsLocal({ provider: "ollama", apiBase: "https://api.example.com" }),
    ).toBe(false);
    expect(modelIsLocal({ provider: "openai", apiBase: "not a url" })).toBe(
      false,
    );
  });

  it("without an address, follows the provider's default", () => {
    expect(modelIsLocal({ provider: "Ollama" })).toBe(true);
    expect(modelIsLocal({ provider: "lmstudio" })).toBe(true);
    expect(modelIsLocal({ provider: "openai" })).toBe(false);
    expect(modelIsLocal({ provider: "anthropic" })).toBe(false);
    expect(modelIsLocal({})).toBe(false);
  });
});

describe("the stall setting", () => {
  it("is the editor's limits when the variable is unset or unreadable", () => {
    for (const value of [undefined, "", "  ", "soon", "-5", "NaN"]) {
      const env = { [STREAM_STALL_ENV]: value };
      expect(stallSecondsSetting(env)).toBe("default");
      expect(streamStallLimitMs({ sawChunk: true, local: false }, env)).toBe(
        STALL_AFTER_FIRST_CHUNK_MS,
      );
      expect(streamStallLimitMs({ sawChunk: false, local: false }, env)).toBe(
        STALL_BEFORE_FIRST_CHUNK_MS,
      );
      expect(streamStallLimitMs({ sawChunk: true, local: true }, env)).toBe(
        STALL_AFTER_FIRST_CHUNK_LOCAL_MS,
      );
      expect(streamStallLimitMs({ sawChunk: false, local: true }, env)).toBe(
        STALL_BEFORE_FIRST_CHUNK_LOCAL_MS,
      );
    }
  });

  it("is off for 0, off, false and no", () => {
    for (const value of ["0", "off", "OFF", "false", " no "]) {
      const env = { [STREAM_STALL_ENV]: value };
      expect(stallSecondsSetting(env)).toBe("off");
      expect(streamStallLimitMs({ sawChunk: true, local: false }, env)).toBe(
        Infinity,
      );
      expect(streamStallLimitMs({ sawChunk: false, local: true }, env)).toBe(
        Infinity,
      );
    }
  });

  it("a number is the seconds between chunks, with longer for the first", () => {
    const env = { [STREAM_STALL_ENV]: "30" };
    expect(stallSecondsSetting(env)).toBe(30);
    for (const local of [true, false]) {
      expect(streamStallLimitMs({ sawChunk: true, local }, env)).toBe(30_000);
      expect(streamStallLimitMs({ sawChunk: false, local }, env)).toBe(
        30_000 * STALL_FIRST_CHUNK_FACTOR,
      );
    }
  });
});

describe("stallMessage", () => {
  it("says how long the model was silent and how to ask again", () => {
    const after = stallMessage({ silentMs: 120_000, sawChunk: true });
    expect(after).toContain("silent for 2 minutes");
    expect(after).toContain(
      "What arrived is shown above and is not part of the conversation",
    );
    expect(after).toContain('send "continue"');
    const before = stallMessage({ silentMs: 600_000, sawChunk: false });
    expect(before).toContain("sent nothing for 10 minutes");
    expect(before).toContain('send "continue"');
  });

  it("has none of the words the backoff wrapper retries on", () => {
    for (const sawChunk of [true, false]) {
      for (const text of [
        stallMessage({ silentMs: 120_000, sawChunk }),
        new StreamStalledError(120_000, sawChunk).message,
      ]) {
        const lower = text.toLowerCase();
        for (const word of [
          "aborted",
          "overloaded",
          "premature",
          "connection reset",
          "socket hang up",
        ]) {
          expect(lower).not.toContain(word);
        }
      }
    }
  });
});

describe("withStallDeadline", () => {
  it("ends a stream that sends one chunk and then nothing: abort, text kept, one message", async () => {
    const abortController = new AbortController();
    const onStatusMessage = vi.fn();
    const reading = readAll(
      withStallDeadline(silentAfter(["Hel"], abortController.signal), {
        local: false,
        onStall: () => abortController.abort(),
        env: {},
      }),
    );

    await vi.advanceTimersByTimeAsync(STALL_AFTER_FIRST_CHUNK_MS - 1);
    expect(abortController.signal.aborted).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    const { chunks, error } = await reading;

    expect(abortController.signal.aborted).toBe(true);
    expect(chunks).toEqual(["Hel"]);
    expect(isStreamStalled(error)).toBe(true);
    expect((error as StreamStalledError).sawChunk).toBe(true);

    const failure = stallFailure(error);
    expect(failure?.name).toBe("StreamStalledError");
    expect(failure?.message).toBe(
      'The model stopped sending its reply and was silent for 2 minutes, so the request was ended. What arrived is shown above and is not part of the conversation; send "continue" to ask again.',
    );
    expect(vi.getTimerCount()).toBe(0);
  });

  it("gives the first chunk the longer limit", async () => {
    const onStall = vi.fn();
    const reading = readAll(
      withStallDeadline(silentAfter<string>([]), {
        local: false,
        onStall,
        env: {},
      }),
    );
    await vi.advanceTimersByTimeAsync(STALL_BEFORE_FIRST_CHUNK_MS - 1);
    expect(onStall).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    const { chunks, error } = await reading;
    expect(onStall).toHaveBeenCalledTimes(1);
    expect(chunks).toEqual([]);
    expect((error as StreamStalledError).sawChunk).toBe(false);
    expect((error as StreamStalledError).silentMs).toBe(
      STALL_BEFORE_FIRST_CHUNK_MS,
    );
  });

  it("waits longer for a local server", async () => {
    const onStall = vi.fn();
    const reading = readAll(
      withStallDeadline(silentAfter(["a"]), {
        local: true,
        onStall,
        env: {},
      }),
    );
    await vi.advanceTimersByTimeAsync(STALL_AFTER_FIRST_CHUNK_MS);
    expect(onStall).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(
      STALL_AFTER_FIRST_CHUNK_LOCAL_MS - STALL_AFTER_FIRST_CHUNK_MS,
    );
    expect(onStall).toHaveBeenCalledTimes(1);
    expect(isStreamStalled((await reading).error)).toBe(true);
  });

  it("uses the variable's seconds, and never ends the stream when it is off", async () => {
    const onStall = vi.fn();
    const quick = readAll(
      withStallDeadline(silentAfter(["a"]), {
        local: true,
        onStall,
        env: { [STREAM_STALL_ENV]: "7" },
      }),
    );
    await vi.advanceTimersByTimeAsync(7_000);
    expect(onStall).toHaveBeenCalledTimes(1);
    expect(((await quick).error as StreamStalledError).silentMs).toBe(7_000);

    const off = vi.fn();
    let settled = false;
    void readAll(
      withStallDeadline(silentAfter(["a"]), {
        local: false,
        onStall: off,
        env: { [STREAM_STALL_ENV]: "0" },
      }),
    ).then(() => {
      settled = true;
    });
    await vi.advanceTimersByTimeAsync(STALL_BEFORE_FIRST_CHUNK_LOCAL_MS * 4);
    expect(off).not.toHaveBeenCalled();
    expect(settled).toBe(false);
  });

  it("passes a finished stream through unchanged and leaves no timer", async () => {
    const onStall = vi.fn();
    const stream = (async function* () {
      yield 1;
      yield 2;
      yield 3;
    })();
    const { chunks, error } = await readAll(
      withStallDeadline(stream, { local: false, onStall, env: {} }),
    );
    expect(chunks).toEqual([1, 2, 3]);
    expect(error).toBeUndefined();
    expect(onStall).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("steady chunks never stall, however long the reply takes", async () => {
    const onStall = vi.fn();
    const stream = (async function* () {
      for (let i = 0; i < 10; i++) {
        await new Promise((r) => setTimeout(r, STALL_AFTER_FIRST_CHUNK_MS - 1));
        yield i;
      }
    })();
    const reading = readAll(
      withStallDeadline(stream, { local: false, onStall, env: {} }),
    );
    await vi.advanceTimersByTimeAsync(STALL_AFTER_FIRST_CHUNK_MS * 10);
    expect((await reading).chunks).toHaveLength(10);
    expect(onStall).not.toHaveBeenCalled();
  });

  it("passes the stream's own error through, without a stall", async () => {
    const onStall = vi.fn();
    const stream = (async function* () {
      yield "a";
      throw new Error("connection reset");
    })();
    const { chunks, error } = await readAll(
      withStallDeadline(stream, { local: false, onStall, env: {} }),
    );
    expect(chunks).toEqual(["a"]);
    expect((error as Error).message).toBe("connection reset");
    expect(isStreamStalled(error)).toBe(false);
    expect(onStall).not.toHaveBeenCalled();
  });

  it("closes the stream when the reader stops early", async () => {
    let closed = false;
    const stream = (async function* () {
      try {
        yield 1;
        yield 2;
      } finally {
        closed = true;
      }
    })();
    for await (const chunk of withStallDeadline(stream, {
      local: false,
      onStall: vi.fn(),
      env: {},
    })) {
      expect(chunk).toBe(1);
      break;
    }
    expect(closed).toBe(true);
    expect(vi.getTimerCount()).toBe(0);
  });
});

describe("throwIfStalled", () => {
  it("throws the failure for a stall and nothing for any other error", () => {
    expect(() => throwIfStalled(new StreamStalledError(120_000, true))).toThrow(
      "silent for 2 minutes",
    );
    expect(() => throwIfStalled(new Error("Request aborted"))).not.toThrow();
    expect(() => throwIfStalled(undefined)).not.toThrow();
  });
});

describe("stallFailure", () => {
  it("is undefined for any other error", () => {
    expect(stallFailure(new Error("Request aborted"))).toBeUndefined();
    expect(stallFailure(undefined)).toBeUndefined();
  });

  it("is an error that carries the sentence, and says what the person's message did", () => {
    const failure = stallFailure(new StreamStalledError(600_000, false));
    expect(failure).toBeInstanceOf(Error);
    expect(failure?.message).toContain("sent nothing for 10 minutes");
    expect(failure?.message).toContain("Your message is kept");
  });

  it("avoids the words the backoff wrapper retries on", () => {
    for (const sawChunk of [true, false]) {
      const text = stallFailure(
        new StreamStalledError(120_000, sawChunk),
      )!.message.toLowerCase();
      expect(text).not.toContain("aborted");
      expect(text).not.toContain("overloaded");
    }
  });
});
