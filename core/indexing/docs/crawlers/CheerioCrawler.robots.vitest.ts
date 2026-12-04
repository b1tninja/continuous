import http from "node:http";
import type { AddressInfo } from "node:net";

import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { setHostResolver } from "../../../util/networkAddress";
import { RobotsCache } from "../../../util/robots";

import CheerioCrawler from "./CheerioCrawler";
import { crawlerRobotsGate } from "./robotsGate";

/**
 * A plain HTTP proxy answers for every host, so what the crawler asks for can
 * be read from `seen`. The robots.txt of docs.test closes /private to the
 * docs crawler; broken.test answers its robots.txt with a 500.
 */
describe("CheerioCrawler and robots.txt", () => {
  let proxy: http.Server;
  let options: { proxy: string; useSystemCa: false };
  let seen: string[] = [];

  beforeAll(async () => {
    // docs.test and broken.test do not exist: a real lookup can take seconds to
    // fail on a slow resolver and is not what is under test
    setHostResolver(async () => ["93.184.216.34"]);
    for (const k of ["HTTP_PROXY", "http_proxy", "NO_PROXY", "no_proxy"]) {
      delete process.env[k];
    }
    proxy = http.createServer((req, res) => {
      const url = req.url ?? "";
      seen.push(url);
      if (url === "http://docs.test/robots.txt") {
        res.setHeader("content-type", "text/plain");
        res.end("User-agent: Continuous-Crawler\nDisallow: /private\n");
      } else if (url === "http://broken.test/robots.txt") {
        res.statusCode = 500;
        res.end();
      } else if (url.endsWith("/robots.txt")) {
        res.statusCode = 404;
        res.end();
      } else if (url === "http://docs.test/") {
        res.setHeader("content-type", "text/html");
        res.end('<a href="/private/x">x</a><a href="/ok">ok</a>root');
      } else if (url === "http://broken.test/") {
        res.setHeader("content-type", "text/html");
        res.end("root");
      } else {
        res.end("page");
      }
    });
    await new Promise<void>((r) => proxy.listen(0, "127.0.0.1", r));
    options = {
      proxy: `http://127.0.0.1:${(proxy.address() as AddressInfo).port}`,
      useSystemCa: false,
    };
  });

  beforeEach(() => {
    seen = [];
  });

  afterAll(async () => {
    setHostResolver();
    (proxy as any).closeAllConnections?.();
    await new Promise((r) => proxy.close(r));
  });

  const crawl = async (start: string) => {
    const crawler = new CheerioCrawler(
      new URL(start),
      10,
      1,
      options,
      crawlerRobotsGate(options, new RobotsCache()),
    );
    const paths: string[] = [];
    for await (const page of crawler.crawl()) paths.push(page.path);
    return paths;
  };

  it("skips a page robots.txt disallows and never requests it", async () => {
    const paths = await crawl("http://docs.test/");
    expect(paths).toEqual(expect.arrayContaining(["/", "/ok"]));
    expect(paths).not.toContain("/private/x");
    expect(seen).not.toContain("http://docs.test/private/x");
  });

  it("reads robots.txt once for the whole crawl", async () => {
    await crawl("http://docs.test/");
    expect(
      seen.filter((u) => u === "http://docs.test/robots.txt"),
    ).toHaveLength(1);
  });

  it("crawls nothing on a site whose robots.txt is unreachable", async () => {
    const paths = await crawl("http://broken.test/");
    expect(paths).toEqual([]);
    expect(seen).not.toContain("http://broken.test/");
  });
});
