import { describe, expect, it } from "vitest";

import { ContextProviderExtras } from "../../";

import CurrentFileContextProvider, {
  SECRET_FILE_NOTICE,
} from "./CurrentFileContextProvider";

function extrasFor(path: string, contents: string): ContextProviderExtras {
  return {
    ide: {
      getCurrentFile: async () => ({ isUntitled: false, path, contents }),
      getWorkspaceDirs: async () => ["file:///work/proj"],
    },
  } as unknown as ContextProviderExtras;
}

describe("CurrentFileContextProvider", () => {
  it("sends an ordinary file's contents", async () => {
    const provider = new CurrentFileContextProvider({});
    const [item] = await provider.getContextItems(
      "",
      extrasFor("file:///work/proj/src/a.ts", "export const a = 1;"),
    );
    expect(item.content).toContain("export const a = 1;");
    expect(item.uri?.value).toBe("file:///work/proj/src/a.ts");
  });

  it.each([
    "file:///work/proj/.env",
    "file:///work/proj/.env.production",
    "file:///work/proj/deploy/server.pem",
    "file:///home/alex/.ssh/config",
  ])("names %s and does not send its contents", async (path) => {
    const provider = new CurrentFileContextProvider({});
    const [item] = await provider.getContextItems(
      "non-mention-usage",
      extrasFor(path, "API_KEY=sk-live-0123456789"),
    );
    expect(item.content).not.toContain("sk-live-0123456789");
    expect(item.content).toContain(SECRET_FILE_NOTICE);
    expect(item.uri?.value).toBe(path);
  });
});
