import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import type { BranchAndDir } from "..";
import generateRepoMap from "../util/generateRepoMap";
import { CodeSnippetsCodebaseIndex } from "./CodeSnippetsIndex";
import { SqliteDb } from "./refreshIndex";
import { tagToString } from "./utils";
import { fakeLlm, MemoryWorkspace } from "./test/memoryWorkspace";

/** Every line that starts with `fn ` is one signature. */
function fakeSnippets(_path: string, content: string) {
  return Promise.resolve(
    content
      .split("\n")
      .filter((line) => line.startsWith("fn "))
      .map((line, i) => ({
        title: line.slice(3),
        signature: line,
        content: `${line} {}`,
        startLine: i,
        endLine: i,
      })),
  );
}

async function signatures(ws: MemoryWorkspace, tags?: BranchAndDir[]) {
  const { groupedByUri } =
    await CodeSnippetsCodebaseIndex.getPathsAndSignatures(
      [ws.root],
      0,
      100,
      0,
      100,
      tags,
    );
  return Object.fromEntries(
    Object.entries(groupedByUri).map(([uri, sigs]) => [
      uri.slice(ws.root.length + 1),
      sigs,
    ]),
  );
}

describe("repo map signatures of one branch", () => {
  const ws = new MemoryWorkspace("snippets");
  const onMain = [{ directory: ws.root, branch: "main" }];
  const onFeature = [{ directory: ws.root, branch: "feature" }];

  beforeAll(async () => {
    vi.spyOn(
      CodeSnippetsCodebaseIndex.prototype,
      "getSnippetsInFile",
    ).mockImplementation(fakeSnippets);
    const index = new CodeSnippetsCodebaseIndex(ws.ide);

    ws.write("shared.txt", "fn shared()");
    ws.write("changed.txt", "fn oldOne()\nfn oldTwo()");
    await ws.index(index);

    ws.branch = "feature";
    ws.write("changed.txt", "fn newOne()\nfn newTwo()");
    ws.write("added.txt", "fn added()");
    await ws.index(index);

    // An edit on the feature branch of a file both branches had
    ws.write("edited.txt", "fn beforeOne()\nfn beforeTwo()");
    await ws.index(index);
    ws.branch = "main";
    ws.remove("added.txt");
    ws.write("changed.txt", "fn oldOne()\nfn oldTwo()");
    await ws.index(index);
    ws.branch = "feature";
    ws.write("added.txt", "fn added()");
    ws.write("changed.txt", "fn newOne()\nfn newTwo()");
    ws.write("edited.txt", "fn afterOne()");
    await ws.index(index);
  });

  afterAll(() => {
    vi.restoreAllMocks();
  });

  it("leaves out signatures that exist only on another branch", async () => {
    expect(await signatures(ws, onMain)).toEqual({
      "shared.txt": ["fn shared()"],
      "changed.txt": ["fn oldOne()", "fn oldTwo()"],
      "edited.txt": ["fn beforeOne()", "fn beforeTwo()"],
    });
    expect(await signatures(ws, onFeature)).toEqual({
      "shared.txt": ["fn shared()"],
      "changed.txt": ["fn newOne()", "fn newTwo()"],
      "added.txt": ["fn added()"],
      "edited.txt": ["fn afterOne()"],
    });
  });

  it("returns nothing for a branch that was never indexed, or for no tags", async () => {
    expect(
      await signatures(ws, [{ directory: ws.root, branch: "unknown" }]),
    ).toEqual({});
    expect(await signatures(ws, [])).toEqual({});
  });

  it("the repo map shows the signatures of the current branch", async () => {
    const map = await generateRepoMap(fakeLlm(), ws.ide, {
      includeSignatures: true,
      outputRelativeUriPaths: true,
    });
    expect(map).toContain("fn newOne()");
    expect(map).toContain("fn shared()");
    expect(map).not.toContain("fn oldOne()");
    expect(map).not.toContain("fn beforeTwo()");
  });

  it("@code lists the snippets of the current branch only", async () => {
    const titles = async (branch: string) =>
      (
        await CodeSnippetsCodebaseIndex.getAll({
          directory: ws.root,
          branch,
          artifactId: CodeSnippetsCodebaseIndex.artifactId,
        })
      )
        .map((item) => item.title)
        .sort();
    expect(await titles("main")).toEqual([
      "beforeOne()",
      "beforeTwo()",
      "oldOne()",
      "oldTwo()",
      "shared()",
    ]);
    expect(await titles("feature")).toEqual([
      "added()",
      "afterOne()",
      "newOne()",
      "newTwo()",
      "shared()",
    ]);
  });

  it("the repo map of a subfolder uses the branch of its workspace", async () => {
    const sub = new MemoryWorkspace("sub");
    const index = new CodeSnippetsCodebaseIndex(sub.ide);
    sub.write("pkg/a.txt", "fn onMain()");
    await sub.index(index);
    sub.branch = "dev";
    sub.write("pkg/a.txt", "fn onDev()");
    await sub.index(index);

    const map = await generateRepoMap(fakeLlm(), sub.ide, {
      dirUris: [sub.uri("pkg")],
      includeSignatures: true,
      outputRelativeUriPaths: true,
    });
    expect(map).toContain("fn onDev()");
    expect(map).not.toContain("fn onMain()");
  });
});
