import { describe, expect, it } from "vitest";
import { fileUriFromPath, openTargetFor } from "./openMcpFile";

describe("fileUriFromPath", () => {
  it("turns a Windows path into a file URI", () => {
    expect(fileUriFromPath("C:\\Users\\dev\\.continuous\\config.yaml")).toBe(
      "file:///C:/Users/dev/.continuous/config.yaml",
    );
  });
  it("encodes spaces and non-ASCII characters", () => {
    expect(fileUriFromPath("D:\\Projekte\\Zoë Müller\\mcp server.yaml")).toBe(
      "file:///D:/Projekte/Zo%C3%AB%20M%C3%BCller/mcp%20server.yaml",
    );
  });
  it("handles a POSIX path and a UNC path", () => {
    expect(fileUriFromPath("/home/me/my dir/a.yaml")).toBe(
      "file:///home/me/my%20dir/a.yaml",
    );
    expect(fileUriFromPath("\\\\srv\\share\\a b.yaml")).toBe(
      "file://srv/share/a%20b.yaml",
    );
  });
  it("leaves a URI as it is", () => {
    const u = "file:///c%3A/Users/dev/a%20b.yaml";
    expect(fileUriFromPath(u)).toBe(u);
    expect(fileUriFromPath("vscode-remote://wsl/home/a.yaml")).toBe(
      "vscode-remote://wsl/home/a.yaml",
    );
  });
});

describe("openTargetFor", () => {
  it("opens the server's own file, named as the person knows it", () => {
    expect(openTargetFor("C:\\x\\a.yaml", "file:///cfg.yaml")).toEqual({
      uri: "file:///C:/x/a.yaml",
      display: "C:\\x\\a.yaml",
    });
  });
  it("falls back to the selected config and says so", () => {
    const t = openTargetFor(undefined, "file:///home/me/config.yaml");
    expect(t.uri).toBe("file:///home/me/config.yaml");
    expect(t.note).toMatch(/no file of its own/);
  });
  it("has nothing to open when there is neither", () => {
    expect(openTargetFor(undefined, undefined)).toEqual({});
  });
});
