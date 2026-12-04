import type { RequestOptions } from "../../..";
import { fetchWithGuardedRedirects } from "../../../util/guardedFetch";
import { networkFetchWith } from "../../../util/networkFetch";
import {
  robotsFetcherFromFetch,
  sharedRobotsCache,
  type RobotsCache,
} from "../../../util/robots";
import { CRAWLER_PRODUCT_TOKEN } from "../../../web/userAgent";
import { webRequestHeaders } from "../../../web/webHeaders";

/**
 * Whether the docs crawler may fetch a URL by the site's robots.txt (RFC 9309
 * binds a crawler; a fetch the person asked for is not a crawl, so this is
 * used by the crawlers only). The file is read through the same guarded
 * client as the pages (proxy, CA, address checks, the crawler's
 * User-Agent), so it cannot be used to reach an address the pages could not.
 *
 * An unreachable file (a 5xx, a network error, a refused address) disallows
 * the crawl of that site, as the RFC asks of a crawler; a 4xx means no
 * restriction. Verdicts are cached for a day per site in `cache`.
 */
export function crawlerRobotsGate(
  requestOptions: RequestOptions | undefined,
  cache: RobotsCache = sharedRobotsCache,
): (url: URL) => Promise<boolean> {
  const fetchFn = networkFetchWith(requestOptions);
  const fetcher = robotsFetcherFromFetch((url, init) =>
    fetchWithGuardedRedirects(
      new URL(url),
      fetchFn,
      {
        stayOnStartHost: true,
        headersFor: (u) => webRequestHeaders("crawler", u),
      },
      { method: init.method, headers: init.headers },
    ),
  );
  return async (url) =>
    (await cache.verdict(url, CRAWLER_PRODUCT_TOKEN, fetcher)).allowed;
}
