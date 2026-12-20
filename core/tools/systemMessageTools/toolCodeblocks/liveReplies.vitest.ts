import { describe, expect, it } from "vitest";
import { SystemMessageToolCodeblocksFramework } from ".";
import { ChatMessage, PromptLog, Tool } from "../../..";
import { lsTool } from "../../definitions/ls";
import { readFileTool } from "../../definitions/readFile";
import { matchStreamedToolCall } from "../../streamedToolCalls";
import { isTruncatedJson } from "../../../util/truncatedJson";
import { interceptSystemToolCalls } from "../interceptSystemToolCalls";
import {
  TEXT_TOOL_CALL_PROBLEM_KEY,
  textToolCallProblem,
} from "../textToolCallProblem";

/**
 * Replies to the text tool format recorded live on Amazon Bedrock
 * (2026-12-20, 266 tools in the system message, made-up prompts). Each `raw`
 * is a model's whole reply, verbatim. A stream can split a reply anywhere, so
 * every reply is fed in several ways: whole, in pieces of a fixed size, and
 * cut in the middle of every tag.
 */

const framework = new SystemMessageToolCodeblocksFramework();
const TOOLS: Tool[] = [readFileTool, lsTool];

interface Assembled {
  id: string;
  index?: number;
  name: string;
  args: string;
}

/** Fixed-size pieces, and one cut in the middle of every tag. */
function splitsOf(raw: string): string[][] {
  const out: string[][] = [[raw]];
  for (const size of [1, 2, 3, 5, 8, 13]) {
    const pieces: string[] = [];
    for (let i = 0; i < raw.length; i += size) {
      pieces.push(raw.slice(i, i + size));
    }
    out.push(pieces);
  }
  const cuts = new Set<number>();
  for (const tag of [
    "TOOL_ARG",
    "BEGIN_ARG",
    "END_ARG",
    "TOOL_NAME",
    "```",
    "[TOOL_CALLS]",
  ]) {
    for (let at = raw.indexOf(tag); at >= 0; at = raw.indexOf(tag, at + 1)) {
      cuts.add(at + Math.ceil(tag.length / 2));
    }
  }
  const sorted = [...cuts].sort((a, b) => a - b);
  const pieces: string[] = [];
  let from = 0;
  for (const cut of sorted) {
    pieces.push(raw.slice(from, cut));
    from = cut;
  }
  pieces.push(raw.slice(from));
  out.push(pieces.filter(Boolean));
  return out;
}

/**
 * The calls as the IDE assembles them (matched with the consumer's own
 * matcher, fragments appended) and the text left over.
 */
async function intercept(pieces: string[], tools: Tool[] | undefined) {
  async function* stream(): AsyncGenerator<
    ChatMessage[],
    PromptLog | undefined
  > {
    for (const piece of pieces) {
      yield [{ role: "assistant", content: piece }];
    }
    return undefined;
  }
  const calls: Assembled[] = [];
  let text = "";
  for await (const group of interceptSystemToolCalls(
    stream(),
    new AbortController(),
    framework,
    tools,
  )) {
    for (const message of group) {
      if (message.role !== "assistant") continue;
      for (const delta of message.toolCalls ?? []) {
        const { at } = matchStreamedToolCall(delta, calls);
        if (at < 0) {
          calls.push({
            id: delta.id ?? "",
            index: delta.index,
            name: delta.function?.name ?? "",
            args: delta.function?.arguments ?? "",
          });
        } else {
          calls[at].name += delta.function?.name ?? "";
          calls[at].args += delta.function?.arguments ?? "";
        }
      }
      if (typeof message.content === "string") {
        text += message.content;
      } else {
        for (const part of message.content) {
          if (part.type === "text") text += part.text;
        }
      }
    }
  }
  return { calls, text };
}

type Expected = { name: string; args: Record<string, unknown> };

async function expectReply(
  raw: string,
  expected: { calls: Expected[]; text: string },
  // null: no tools passed
  tools: Tool[] | null = TOOLS,
) {
  for (const pieces of splitsOf(raw)) {
    const { calls, text } = await intercept(pieces, tools ?? undefined);
    const where = `split into ${pieces.length} pieces`;
    expect(
      calls.map((c) => ({ name: c.name, args: JSON.parse(c.args || "{}") })),
      where,
    ).toEqual(expected.calls);
    expect(text, where).toBe(expected.text);
    // Every call has its own id
    expect(new Set(calls.map((c) => c.id)).size, where).toBe(calls.length);
    expect(
      calls.every((c) => c.id),
      where,
    ).toBe(true);
  }
}

const problem = (message: string) => ({
  [TEXT_TOOL_CALL_PROBLEM_KEY]: message,
});

const LS_NAMELESS = (line: string) =>
  `The ls call was not run: the line "${line}" gives a value without the name of the parameter it is for, so it was not matched to one of the parameters of ls: dirPath (string, optional), recursive (boolean, optional). Put the parameter's name after BEGIN_ARG: and the value on the lines below it, like this:
\`\`\`tool
TOOL_NAME: ls
BEGIN_ARG: dirPath
path/to/dir
END_ARG
BEGIN_ARG: recursive
false
END_ARG
\`\`\``;

describe("text tool calls from live Bedrock replies", () => {
  it("Qwen3 Coder: TOOL_ARG in place of BEGIN_ARG", async () => {
    // qwen.qwen3-coder-30b-a3b-v1:0, one call, every run
    await expectReply(
      "```tool\nTOOL_NAME: read_file\nTOOL_ARG: filepath\nREADME.md\nEND_ARG\n```",
      {
        calls: [{ name: "read_file", args: { filepath: "README.md" } }],
        text: "",
      },
    );
  });

  it("Qwen3 Coder: three TOOL_ARG calls in one reply", async () => {
    // qwen.qwen3-coder-30b-a3b-v1:0, three calls
    await expectReply(
      "```tool\nTOOL_NAME: read_file\nTOOL_ARG: filepath\nREADME.md\nEND_ARG\n```\n```tool\nTOOL_NAME: read_file\nTOOL_ARG: filepath\nNOTES.md\nEND_ARG\n```\n```tool\nTOOL_NAME: ls\nTOOL_ARG: dirPath\nsrc\nEND_ARG\n```",
      {
        calls: [
          { name: "read_file", args: { filepath: "README.md" } },
          { name: "read_file", args: { filepath: "NOTES.md" } },
          { name: "ls", args: { dirPath: "src" } },
        ],
        text: "\n\n",
      },
    );
  });

  it("Qwen3 Coder and Nova Lite: prose, then a TOOL_ARG call", async () => {
    // qwen.qwen3-coder-30b-a3b-v1:0, talk then call (reasoning on)
    await expectReply(
      "I will first explain in two sentences what I plan to do, then list the contents of the src directory using the ls command.\n\n```tool\nTOOL_NAME: ls\nTOOL_ARG: dirPath\nsrc\nEND_ARG\n```",
      {
        calls: [{ name: "ls", args: { dirPath: "src" } }],
        text: "I will first explain in two sentences what I plan to do, then list the contents of the src directory using the ls command.\n\n",
      },
    );
    // us.amazon.nova-lite-v1:0, talk then call
    await expectReply(
      "I will first explain my actions and then list the contents of the src directory using the `ls` tool. Here is the tool call:\n\n```tool\nTOOL_NAME: ls\nTOOL_ARG: dirPath\nsrc\nEND_ARG\n```",
      {
        calls: [{ name: "ls", args: { dirPath: "src" } }],
        text: "I will first explain my actions and then list the contents of the src directory using the `ls` tool. Here is the tool call:\n\n",
      },
    );
  });

  it("Nova Lite: a value with no parameter name binds to a tool's only required parameter, and is not guessed for ls", async () => {
    // us.amazon.nova-lite-v1:0, three calls
    await expectReply(
      "```tool\nTOOL_NAME: read_file\nTOOL_ARG: README.md\nEND_ARG\n```\n```tool\nTOOL_NAME: read_file\nTOOL_ARG: NOTES.md\nEND_ARG\n```\n```tool\nTOOL_NAME: ls\nTOOL_ARG: src\nEND_ARG\n```",
      {
        calls: [
          { name: "read_file", args: { filepath: "README.md" } },
          { name: "read_file", args: { filepath: "NOTES.md" } },
          { name: "ls", args: problem(LS_NAMELESS("TOOL_ARG: src")) },
        ],
        text: "\n\n",
      },
    );
  });

  it("Qwen3 Coder: a nameless value for ls after prose is refused, not run empty", async () => {
    // qwen.qwen3-coder-30b-a3b-v1:0, talk then call (reasoning off)
    await expectReply(
      "I will first explain in two sentences what I will do, then list the contents of the src directory using the ls command.\n\nI will analyze the provided Ghidra project files to understand the structure and identify key functions for reverse engineering. Then I'll examine the source code directory to locate relevant files for further analysis.\n\n```tool\nTOOL_NAME: ls\nTOOL_ARG: src\nEND_ARG\n```",
      {
        calls: [{ name: "ls", args: problem(LS_NAMELESS("TOOL_ARG: src")) }],
        text: "I will first explain in two sentences what I will do, then list the contents of the src directory using the ls command.\n\nI will analyze the provided Ghidra project files to understand the structure and identify key functions for reverse engineering. Then I'll examine the source code directory to locate relevant files for further analysis.\n\n",
      },
    );
  });

  it("Ministral 3 8B: [TOOL_CALLS] markers with BEGIN_ARG blocks, three calls, the last with no newline", async () => {
    // mistral.ministral-3-8b-instruct, three calls (reasoning on)
    await expectReply(
      "[TOOL_CALLS]read_file\nBEGIN_ARG: filepath\nREADME.md\nEND_ARG\n[TOOL_CALLS]read_file\nBEGIN_ARG: filepath\nNOTES.md\nEND_ARG\n[TOOL_CALLS]ls\nBEGIN_ARG: dirPath\nsrc/\nEND_ARG",
      {
        calls: [
          { name: "read_file", args: { filepath: "README.md" } },
          { name: "read_file", args: { filepath: "NOTES.md" } },
          { name: "ls", args: { dirPath: "src/" } },
        ],
        text: "",
      },
    );
  });

  it("well-formed replies are unchanged (Nova Lite, Ministral, Claude Haiku, GPT-OSS)", async () => {
    // us.amazon.nova-lite-v1:0, one call
    await expectReply(
      "```tool\nTOOL_NAME: read_file\nBEGIN_ARG: filepath\nREADME.md\nEND_ARG\n```",
      {
        calls: [{ name: "read_file", args: { filepath: "README.md" } }],
        text: "",
      },
    );
    // mistral.ministral-3-8b-instruct, three calls (reasoning off)
    await expectReply(
      "```tool\nTOOL_NAME: read_file\nBEGIN_ARG: filepath\nREADME.md\nEND_ARG\n```\n\n```tool\nTOOL_NAME: read_file\nBEGIN_ARG: filepath\nNOTES.md\nEND_ARG\n```\n\n```tool\nTOOL_NAME: ls\nBEGIN_ARG: dirPath\nsrc\nEND_ARG\n```",
      {
        calls: [
          { name: "read_file", args: { filepath: "README.md" } },
          { name: "read_file", args: { filepath: "NOTES.md" } },
          { name: "ls", args: { dirPath: "src" } },
        ],
        text: "\n\n\n\n",
      },
    );
    // us.anthropic.claude-haiku-4-5-20251001-v1:0, three calls
    await expectReply(
      "I'll make all three tool calls for you.\n\n```tool\nTOOL_NAME: read_file\nBEGIN_ARG: filepath\nREADME.md\nEND_ARG\n```\n\n```tool\nTOOL_NAME: read_file\nBEGIN_ARG: filepath\nNOTES.md\nEND_ARG\n```\n\n```tool\nTOOL_NAME: ls\nBEGIN_ARG: dirPath\nsrc\nEND_ARG\n```",
      {
        calls: [
          { name: "read_file", args: { filepath: "README.md" } },
          { name: "read_file", args: { filepath: "NOTES.md" } },
          { name: "ls", args: { dirPath: "src" } },
        ],
        text: "I'll make all three tool calls for you.\n\n\n\n\n\n",
      },
    );
    // openai.gpt-oss-120b-1:0, three calls (reasoning on): no newline
    // before the fence
    await expectReply(
      "I will call read_file for README.md.```tool\nTOOL_NAME: read_file\nBEGIN_ARG: filepath\nREADME.md\nEND_ARG\n```",
      {
        calls: [{ name: "read_file", args: { filepath: "README.md" } }],
        text: "I will call read_file for README.md.",
      },
    );
  });

  it("GPT-OSS 120B: prose that describes a call is not a call", async () => {
    // openai.gpt-oss-120b-1:0, one call (reasoning off)
    const raw = 'We will call read_file with filepath "README.md".';
    await expectReply(raw, { calls: [], text: raw });
  });

  it("with no tools passed, the repaired spellings still parse and a nameless value is left as written", async () => {
    await expectReply(
      "```tool\nTOOL_NAME: read_file\nTOOL_ARG: filepath\nREADME.md\nEND_ARG\n```",
      {
        calls: [{ name: "read_file", args: { filepath: "README.md" } }],
        text: "",
      },
      null,
    );
    // As before this change: the name is kept, with an empty value
    await expectReply(
      "```tool\nTOOL_NAME: read_file\nBEGIN_ARG: README.md\nEND_ARG\n```",
      {
        calls: [{ name: "read_file", args: { "README.md": "" } }],
        text: "",
      },
      null,
    );
  });
});

describe("text tool calls that cannot be read", () => {
  it("a call whose only line after the name is not an argument (nor a parameter as `key: value`) is refused, and the line does not leak", async () => {
    // Made up: no live reply had this shape once TOOL_ARG was read
    await expectReply(
      "Reading it now.\n```tool\nTOOL_NAME: read_file\npath: README.md\n```\nDone.",
      {
        calls: [
          {
            name: "read_file",
            args: problem(`The read_file call was not run: no arguments were read from it, because the line "path: README.md" is not an argument. Each argument is a line "BEGIN_ARG: <parameter name>", the value on the lines below it, then a line "END_ARG". The parameters of read_file: filepath (string, required). Write it like this:
\`\`\`tool
TOOL_NAME: read_file
BEGIN_ARG: filepath
path/to/the_file.txt
END_ARG
\`\`\``),
          },
        ],
        text: "Reading it now.\n\nDone.",
      },
    );
  });

  it("a fenced block with no TOOL_NAME line is refused as a call with no name, not thrown", async () => {
    const { calls, text } = await intercept(
      ['```tool\n{"name": "read_file"}\n```\nAfter.'],
      TOOLS,
    );
    expect(text).toBe("\nAfter.");
    expect(calls).toHaveLength(1);
    expect(calls[0].name).toBe("");
    expect(textToolCallProblem(calls[0].args)).toBe(
      `This tool call was not run: the line after \`\`\`tool must be "TOOL_NAME: <tool name>", and it was "{"name": "read_file"}". Write the call like this:
\`\`\`tool
TOOL_NAME: <tool name>
BEGIN_ARG: <parameter name>
<value>
END_ARG
\`\`\``,
    );
  });

  it("a nameless call after a good one stays its own call", async () => {
    const { calls } = await intercept(
      [
        "```tool\nTOOL_NAME: ls\nBEGIN_ARG: dirPath\nsrc\nEND_ARG\n```\n```tool\nTOOL_NAME:\n```",
      ],
      TOOLS,
    );
    expect(calls.map((c) => c.name)).toEqual(["ls", ""]);
    expect(JSON.parse(calls[0].args)).toEqual({ dirPath: "src" });
    expect(textToolCallProblem(calls[1].args)).toContain(
      'and it was "TOOL_NAME:"',
    );
  });

  it("a BEGIN_ARG line with no name binds its value like a nameless TOOL_ARG", async () => {
    await expectReply(
      "```tool\nTOOL_NAME: read_file\nBEGIN_ARG:\nREADME.md\nEND_ARG\n```",
      {
        calls: [{ name: "read_file", args: { filepath: "README.md" } }],
        text: "",
      },
    );
  });

  it("a reply that stops inside an argument leaves the arguments incomplete, so the call is not run", async () => {
    const { calls } = await intercept(
      [
        "```tool\nTOOL_NAME: create_new_file\nBEGIN_ARG: filepath\na.txt\nEND_ARG\nBEGIN_ARG: contents\nhello",
      ],
      TOOLS,
    );
    expect(calls).toHaveLength(1);
    expect(isTruncatedJson(calls[0].args)).toBe(true);
  });

  it("a reply that stops in the middle of a possible call start keeps that text", async () => {
    const { calls, text } = await intercept(
      ["See note [TOOL", "\n[TOOL", "\n``"],
      TOOLS,
    );
    expect(calls).toEqual([]);
    expect(text).toBe("See note [TOOL\n[TOOL\n``");
  });
});
