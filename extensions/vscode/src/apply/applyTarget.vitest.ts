import { describe, expect, it } from "vitest";

import {
  documentChanged,
  editorMatchesFilepath,
  isWindowsDrivePath,
  pathOfFileUri,
  reconcileStamp,
  windowsPathsEqual,
} from "./applyTarget";

describe("reconcileStamp", () => {
  const captured = { uri: "file:///ws/a.ts", version: 3, text: "a" };
  it("keeps the stamp when nothing moved", () => {
    expect(reconcileStamp(captured, captured)).toBe(captured);
  });
  it("adopts a newer version when the text is the same", () => {
    expect(
      reconcileStamp(captured, { uri: captured.uri, version: 9, text: "a" }),
    ).toEqual({ ...captured, version: 9 });
  });
  it("refuses when the text differs", () => {
    expect(
      reconcileStamp(captured, { uri: captured.uri, version: 4, text: "ab" }),
    ).toBeUndefined();
  });
  it("refuses a different file even with the same text", () => {
    expect(
      reconcileStamp(captured, {
        uri: "file:///ws/b.ts",
        version: 3,
        text: "a",
      }),
    ).toBeUndefined();
    expect(
      reconcileStamp(captured, {
        uri: "file:///ws/b.ts",
        version: 5,
        text: "a",
      }),
    ).toBeUndefined();
  });
  it("refuses a closed document and a stamp without text", () => {
    expect(reconcileStamp(captured, undefined)).toBeUndefined();
    expect(
      reconcileStamp(
        { uri: captured.uri, version: 3 },
        { uri: captured.uri, version: 4, text: "a" },
      ),
    ).toBeUndefined();
  });
  it("treats the empty text as text", () => {
    expect(
      reconcileStamp(
        { uri: captured.uri, version: 1, text: "" },
        { uri: captured.uri, version: 2, text: "" },
      ),
    ).toEqual({ uri: captured.uri, version: 2, text: "" });
  });
});

describe("documentChanged", () => {
  const captured = { uri: "file:///ws/a.ts", version: 3 };

  it("is unchanged for the same document and version", () => {
    expect(documentChanged(captured, captured)).toBe(false);
  });

  it("treats a different open document as a different target", () => {
    expect(
      documentChanged(captured, { uri: "file:///ws/b.ts", version: 3 }),
    ).toBe(true);
    expect(documentChanged(captured, undefined)).toBe(true);
  });

  it("treats a newer version as an edit that must not be overwritten", () => {
    expect(
      documentChanged(captured, { uri: "file:///ws/a.ts", version: 4 }),
    ).toBe(true);
  });
});

describe("isWindowsDrivePath", () => {
  it("accepts drive paths with either slash", () => {
    expect(isWindowsDrivePath("C:\\a\\b")).toBe(true);
    expect(isWindowsDrivePath("d:/a/b")).toBe(true);
  });
  it("rejects URIs, POSIX paths, relative paths and a bare drive", () => {
    expect(isWindowsDrivePath("file:///c%3A/a")).toBe(false);
    expect(isWindowsDrivePath("/ws/a.ts")).toBe(false);
    expect(isWindowsDrivePath("a.ts")).toBe(false);
    expect(isWindowsDrivePath("C:")).toBe(false);
    expect(isWindowsDrivePath("")).toBe(false);
  });
});

describe("windowsPathsEqual", () => {
  it("ignores drive-letter case, slash direction and path case", () => {
    expect(windowsPathsEqual("c:\\A\\b.md", "C:/a/B.md")).toBe(true);
  });
  it("is false for different files or non-Windows paths", () => {
    expect(windowsPathsEqual("C:\\a\\b.md", "C:\\a\\c.md")).toBe(false);
    expect(windowsPathsEqual("/a/b", "/a/b")).toBe(false);
  });
});

describe("pathOfFileUri", () => {
  it("gives one path for the two spellings of a Windows file URI", () => {
    expect(pathOfFileUri("file:///c%3A/dir/a.md")).toBe("c:/dir/a.md");
    expect(pathOfFileUri("file:///C:/dir/a.md")).toBe("C:/dir/a.md");
  });
  it("keeps a POSIX path as it is", () => {
    expect(pathOfFileUri("file:///ws/src/a.ts")).toBe("/ws/src/a.ts");
  });
  it("is undefined for a plain path, another scheme, a UNC host or garbage", () => {
    expect(pathOfFileUri("C:\\dir\\a.md")).toBeUndefined();
    expect(pathOfFileUri("vscode-remote://x/a.md")).toBeUndefined();
    expect(pathOfFileUri("file://server/share/a.md")).toBeUndefined();
    expect(pathOfFileUri("file:///%E0%A4%A")).toBeUndefined();
  });
});

describe("editorMatchesFilepath", () => {
  const editor = { uri: "file:///ws/src/a.ts", fsPath: "/ws/src/a.ts" };

  it("matches the URI and the filesystem path", () => {
    expect(editorMatchesFilepath(editor, "file:///ws/src/a.ts")).toBe(true);
    expect(editorMatchesFilepath(editor, "/ws/src/a.ts")).toBe(true);
  });

  it("matches a Windows path despite drive-letter case and slash direction", () => {
    const win = {
      uri: "file:///c%3A/github/x/a.md",
      fsPath: "c:\\github\\x\\a.md",
    };
    expect(editorMatchesFilepath(win, "C:\\github\\x\\a.md")).toBe(true);
    expect(editorMatchesFilepath(win, "C:/github/x/a.md")).toBe(true);
    expect(editorMatchesFilepath(win, "C:\\github\\x\\b.md")).toBe(false);
  });
  // A file outside the workspace is targeted by the URI `absoluteLocalUri`
  // builds, not the one VS Code reports for the open document.
  it("matches an outside-workspace file named by a differently spelled file URI", () => {
    const win = {
      uri: "file:///c%3A/Users/Me/config/settings.yaml",
      fsPath: "c:\\Users\\Me\\config\\settings.yaml",
    };
    expect(
      editorMatchesFilepath(win, "file:///C:/Users/Me/config/settings.yaml"),
    ).toBe(true);
    expect(
      editorMatchesFilepath(win, "file:///c:/Users/Me/config/settings.yaml"),
    ).toBe(true);
  });
  it("does not match a different outside-workspace file", () => {
    const win = {
      uri: "file:///c%3A/Users/Me/a.yaml",
      fsPath: "c:\\Users\\Me\\a.yaml",
    };
    expect(editorMatchesFilepath(win, "file:///C:/Users/Me/b.yaml")).toBe(
      false,
    );
    expect(editorMatchesFilepath(win, "file:///C:/Users/You/a.yaml")).toBe(
      false,
    );
  });
  it("decodes spaces and other escapes in the path", () => {
    const win = {
      uri: "file:///c%3A/My%20Docs/a%23b.md",
      fsPath: "c:\\My Docs\\a#b.md",
    };
    expect(editorMatchesFilepath(win, "file:///C:/My%20Docs/a%23b.md")).toBe(
      true,
    );
  });
  it("matches a POSIX file URI by its path", () => {
    const posix = { uri: "file:///ws/src/a.ts", fsPath: "/ws/src/a.ts" };
    expect(editorMatchesFilepath(posix, "file:///ws/src/a.ts")).toBe(true);
    expect(editorMatchesFilepath(posix, "file:///ws/src/b.ts")).toBe(false);
  });
  it("does not match a different file that merely ends with the same name", () => {
    expect(editorMatchesFilepath(editor, "file:///other/a.ts")).toBe(false);
    expect(editorMatchesFilepath(editor, "a.ts")).toBe(false);
  });
});
