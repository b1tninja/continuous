import { afterEach, describe, expect, it, vi } from "vitest";
import { setHostResolver } from "../../util/networkAddress";

vi.mock("../permissions/userTrustedDomains", () => ({
  readUserTrustedDomains: () => ["docs.example.com", "github.io"],
}));

import { fetchUrlContentImpl } from "./fetchUrlContent";

afterEach(() => setHostResolver(undefined));

const page = () =>
  new Response("<html><body><p>hello</p></body></html>", {
    status: 200,
    headers: { "content-type": "text/html" },
  });
const redirect = (to: string) =>
  new Response(null, { status: 302, headers: { location: to } });

const run = (url: string, fetch: any) =>
  fetchUrlContentImpl({ url }, { fetch } as any);

describe("a trusted host's redirect (WB11)", () => {
  it("is not followed to a user-published host the person also trusts", async () => {
    setHostResolver(async () => ["93.184.215.14"]);
    const fetch = vi.fn(async (u: URL) =>
      u.hostname === "docs.example.com"
        ? redirect("https://alice.github.io/page")
        : page(),
    );
    const [item] = await run("https://docs.example.com/a", fetch);
    expect(item.status).toBe("refused");
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it("is still followed to another trusted host", async () => {
    setHostResolver(async () => ["93.184.215.14"]);
    const fetch = vi.fn(async (u: URL) =>
      u.hostname === "docs.example.com"
        ? redirect("https://api.docs.example.com/page")
        : page(),
    );
    const [item] = await run("https://docs.example.com/a", fetch);
    expect(item.status).toBe("ok");
    expect(fetch).toHaveBeenCalledTimes(2);
  });
});
