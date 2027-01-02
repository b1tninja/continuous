import type { ChatHistoryItem } from "core/index.js";
import { describe, expect, it, vi } from "vitest";

import type { CopyOutcome } from "../util/clipboardWrite.js";

import { codeBlocks } from "./codeBlocks.js";
import {
  cleanForCopy,
  handleCopyCommand,
  RAW_COPY_WARNING,
} from "./copyCommand.js";

const SECRET = ["ghp", "A1b2C3d4E5f6G7h8I9j0K1l2M3n4O5p6Q7r8"].join("_");

const item = (role: "user" | "assistant" | "system", content: string) =>
  ({ message: { role, content }, contextItems: [] }) as ChatHistoryItem;

function setup(
  history: ChatHistoryItem[],
  outcome: CopyOutcome = { method: "helper", helper: "pbcopy" },
) {
  const copy = vi.fn(async (_t: string) => outcome);
  const save = vi.fn((_t: string) => "/tmp/saved/reply.md");
  const run = async (...args: string[]) =>
    (await handleCopyCommand(args, { history: () => history, copy, save }))
      .output ?? "";
  return { copy, save, run };
}

const history = [
  item("user", "q1"),
  item("assistant", "first **answer**"),
  item("user", "q2"),
  {
    ...item(
      "assistant",
      "<think>hidden plan</think>\r\n## Second\r\n\r\n```ts\r\nlet a = 1;\r\n```",
    ),
    reasoning: { active: false, text: "private reasoning", startAt: 0 },
  },
  item("assistant", ""),
  item("system", "a notice"),
];

describe("/copy", () => {
  it("copies the last reply's Markdown without reasoning", async () => {
    const { copy, run } = setup(history);
    const out = await run();
    const expected = "## Second\n\n```ts\nlet a = 1;\n```";
    expect(copy).toHaveBeenCalledWith(expected);
    expect(out).toContain(
      `Copied ${expected.length} characters to the clipboard (pbcopy).`,
    );
  });

  it("/copy 2 copies the reply before", async () => {
    const { copy, run } = setup(history);
    await run("2");
    expect(copy).toHaveBeenCalledWith("first **answer**");
    expect(await run("3")).toContain("only 2 replies");
  });

  it("says when there is nothing to copy and refuses bad arguments", async () => {
    const { copy, run } = setup([item("user", "q")]);
    expect(await run()).toContain("Nothing to copy yet");
    for (const bad of [
      ["0"],
      ["x"],
      ["1", "2"],
      ["--nope"],
      ["code", "0"],
      ["code", "1", "2"],
    ]) {
      expect(await run(...bad)).toContain("Usage: /copy");
    }
    expect(copy).not.toHaveBeenCalled();
  });

  it("masks secrets as /export does, and --raw keeps them with a warning", async () => {
    const { copy, run } = setup([item("assistant", `token ${SECRET} here`)]);
    const out = await run();
    expect(copy.mock.calls[0][0]).not.toContain(SECRET);
    expect(out).toContain("1 value masked");
    expect(out).toContain("/copy --raw");
    expect(await run("--raw")).toContain(RAW_COPY_WARNING);
    expect(copy.mock.calls[1][0]).toContain(SECRET);
  });

  it("removes hidden characters before masking", async () => {
    const split = `${SECRET.slice(0, 10)}\u200B${SECRET.slice(10)}\u202E\x1b`;
    const { copy, run } = setup([item("assistant", `token ${split} here`)]);
    expect(await run()).toContain("3 hidden characters removed");
    expect(copy.mock.calls[0][0]).not.toContain(SECRET);
  });

  it("names the method that was used", async () => {
    const osc = setup(history, { method: "osc52" });
    const sent = await osc.run("2");
    expect(sent).toContain("OSC 52");
    expect(sent).toContain("/copy 2 --file");
    const file = setup(history, { method: "file", path: "/tmp/f/reply.md" });
    expect(await file.run()).toMatch(
      /No clipboard is available here\. Saved \d+ characters to \/tmp\/f\/reply\.md/,
    );
    const long = setup(history, {
      method: "file",
      path: "/tmp/f/reply.md",
      tooLong: true,
    });
    expect(await long.run()).toContain("too long for the terminal's clipboard");
    const tmux = setup(history, { method: "osc52", via: "tmux" });
    expect(await tmux.run()).toContain("(OSC 52 through tmux)");
    const both = setup(history, {
      method: "helper",
      helper: "xclip",
      tmux: true,
    });
    expect(await both.run()).toContain("(xclip and tmux)");
  });

  it("--file saves without trying the clipboard", async () => {
    const { copy, save, run } = setup(history);
    expect(await run("--file")).toContain("/tmp/saved/reply.md");
    expect(save).toHaveBeenCalled();
    expect(copy).not.toHaveBeenCalled();
  });

  it("reports a failure", async () => {
    const { copy, run } = setup(history);
    copy.mockRejectedValueOnce(new Error("disk full"));
    expect(await run()).toContain("Could not copy the reply: disk full");
  });
});

describe("/copy code", () => {
  const fenced = (lang: string, body: string) =>
    `\`\`\`${lang}\n${body}\n\`\`\``;
  const replies = [
    ...history,
    item(
      "assistant",
      `Intro ${SECRET}\n\n${fenced("sh", "make")}\n\nThen:\n\n${fenced("python", "  indented()\nprint(1)")}`,
    ),
  ];

  it("copies the last block, or the one numbered from the top", async () => {
    const { copy, run } = setup(replies);
    const out = await run("code");
    expect(copy).toHaveBeenLastCalledWith("  indented()\nprint(1)");
    expect(out).toContain(
      "Copied code block 2 of 2 (python), 21 characters to the clipboard",
    );
    expect(out).toContain("/copy code 1 takes the first.");
    expect(out).not.toContain("masked");
    await run("code", "1");
    expect(copy).toHaveBeenLastCalledWith("make");
    expect(await run("2", "code")).toContain(
      "Copied the code block (ts), 10 characters",
    );
    expect(copy).toHaveBeenLastCalledWith("let a = 1;");
  });

  it("says when there is no such block", async () => {
    const { copy, run } = setup(replies);
    expect(await run("3", "code")).toContain("no code block");
    expect(await run("code", "3")).toContain("only 2 code blocks");
    expect(copy).not.toHaveBeenCalled();
  });

  it("masks inside the block and counts only what the block held", async () => {
    const { copy, run } = setup([
      item(
        "assistant",
        `a\u200B ${SECRET}\n\n${fenced("", `token=${SECRET}\u202E`)}`,
      ),
    ]);
    const out = await run("code", "1", "--file");
    expect(out).toContain("1 hidden character removed");
    expect(out).toContain("1 value masked");
    expect(out).toContain("/copy code 1 --file --raw");
    await run("code");
    expect(copy.mock.calls[0][0]).not.toContain(SECRET);
  });
});

describe("codeBlocks", () => {
  it("reads tilde and longer fences, list indentation and an open end", () => {
    const text = [
      "```inline``` is not a fence",
      "- step",
      "    ~~~~ js title=x",
      "    a",
      "      b",
      "    ~~~",
      "    ~~~~",
      "````md",
      "```",
      "inner",
      "```",
      "````",
      "```",
      "```",
      "```sh",
      "cut off",
    ].join("\n");
    expect(codeBlocks(text)).toEqual([
      { language: "js", content: "a\n  b\n~~~" },
      { language: "md", content: "```\ninner\n```" },
      { language: "sh", content: "cut off" },
    ]);
  });
});

describe("cleanForCopy", () => {
  it("keeps joiners, emoji selectors and tabs", () => {
    const text = "👩\u200D💻 ❤\uFE0F\ta";
    expect(cleanForCopy(text)).toEqual({ text, removed: 0 });
    expect(cleanForCopy("a\u{E0041}b")).toEqual({ text: "ab", removed: 1 });
  });
});
