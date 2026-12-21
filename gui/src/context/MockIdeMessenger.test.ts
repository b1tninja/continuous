import { ChatMessage } from "core";
import { describe, expect, it } from "vitest";
import { MockIdeMessenger, lastUserMessageIncludes } from "./MockIdeMessenger";
import { releaseInOrder, scriptTurns } from "../util/test/sessions";

function request(text: string) {
  return {
    messages: [{ role: "user", content: text }] as ChatMessage[],
    completionOptions: {},
    title: "t",
  };
}

const tick = () => new Promise<void>((r) => setTimeout(r, 0));

/** Drain a stream in the background, recording what it yielded and when it ended. */
function drain(
  m: MockIdeMessenger,
  text: string,
  signal: AbortSignal = new AbortController().signal,
) {
  const state = { chunks: [] as string[], done: false };
  const finished = (async () => {
    for await (const c of m.llmStreamChat(request(text) as any, signal)) {
      state.chunks.push(c.map((x) => x.content as string).join(""));
    }
    state.done = true;
  })();
  return { state, finished };
}

const two: ChatMessage[] = [
  { role: "assistant", content: "one" },
  { role: "assistant", content: "two" },
];

describe("MockIdeMessenger scripted streams", () => {
  it("shared gate releases every stream at once (the behaviour being replaced)", async () => {
    const m = new MockIdeMessenger();
    m.chatResponse = two;
    const release = m.holdStream();
    const a = drain(m, "a");
    const b = drain(m, "b");
    await tick();
    expect(a.state.chunks).toEqual(["one"]);
    expect(b.state.chunks).toEqual(["one"]);
    release();
    await Promise.all([a.finished, b.finished]);
    // Both finished from one release: no way to release only one.
    expect(a.state.done && b.state.done).toBe(true);
  });

  it("releases two scripted streams independently", async () => {
    const m = new MockIdeMessenger();
    const [sa, sb] = scriptTurns(m, [
      { prompt: "alpha", reply: "A" },
      { prompt: "beta", reply: "B" },
    ]);
    const a = drain(m, "alpha");
    const b = drain(m, "beta");
    await tick();
    expect(a.state.chunks).toEqual(["A"]);
    expect(b.state.chunks).toEqual(["B"]);
    expect(a.state.done || b.state.done).toBe(false);

    sb.release();
    await b.finished;
    await tick();
    expect(b.state.done).toBe(true);
    expect(a.state.done).toBe(false);

    await releaseInOrder([sa]);
    await a.finished;
    expect(a.state.done).toBe(true);
  });

  it("releaseOne passes a single hold", async () => {
    const m = new MockIdeMessenger();
    const s = m.scriptStream(lastUserMessageIncludes("x"), two);
    const d = drain(m, "x");
    await tick();
    expect(d.state.chunks).toEqual(["one"]);
    s.releaseOne();
    await tick();
    expect(d.state.chunks).toEqual(["one", "two"]);
    expect(d.state.done).toBe(false);
    s.releaseOne();
    await d.finished;
    expect(d.state.done).toBe(true);
  });

  it("aborting one stream ends only it", async () => {
    const m = new MockIdeMessenger();
    const sa = m.scriptStream(lastUserMessageIncludes("alpha"), two);
    const sb = m.scriptStream(lastUserMessageIncludes("beta"), two);
    const ca = new AbortController();
    const a = drain(m, "alpha", ca.signal);
    const b = drain(m, "beta");
    await tick();
    ca.abort();
    await a.finished;
    await tick();
    expect(sa.aborted()).toBe(true);
    expect(sb.aborted()).toBe(false);
    expect(b.state.done).toBe(false);
    sb.release();
    await b.finished;
    expect(b.state.chunks).toEqual(["one", "two"]);
    expect(sb.aborted()).toBe(false);
  });

  it("falls back to chatResponse and the shared gate when nothing matches", async () => {
    const m = new MockIdeMessenger();
    const s = m.scriptStream(lastUserMessageIncludes("scripted"), two);
    m.setChatResponseText("fallback");
    const release = m.holdStream();
    const d = drain(m, "something else");
    await tick();
    expect(d.state.chunks).toEqual(["fallback"]);
    expect(s.started()).toBe(false);
    release();
    await d.finished;
    expect(d.state.done).toBe(true);
  });

  it("consumes a script once", async () => {
    const m = new MockIdeMessenger();
    const s = m.scriptStream(lastUserMessageIncludes("p"), two);
    s.release();
    const first = drain(m, "p");
    await first.finished;
    expect(first.state.chunks).toEqual(["one", "two"]);
    expect(s.started()).toBe(true);
    m.setChatResponseText("after");
    const second = drain(m, "p");
    await second.finished;
    expect(second.state.chunks).toEqual(["after"]);
  });
});
