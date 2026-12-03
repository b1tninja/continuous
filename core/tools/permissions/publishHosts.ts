import { normalizeHost } from "./destinations";

/**
 * Hosts where anyone can publish a page by construction (ROADMAP WB11,
 * decided 2026-11-15). Content on them is not the host's own, so a person
 * trusting the name does not trust what is served there, and the trusted-host
 * allow (B56) never settles a call to one. Matching is by whole host label: a
 * host is on the list when it is an entry or a subdomain of one, never when an
 * entry merely appears inside it as a prefix or a suffix of a longer label.
 *
 * Model hubs and raw file hosts, gist and paste hosts, object storage and
 * static-site hosts. Naming a host here only stops the automatic allow; the
 * call still asks as any other fetch does.
 */
export const USER_PUBLISHED_HOSTS: readonly string[] = [
  // Model hubs and raw file hosts
  "huggingface.co",
  "raw.githubusercontent.com",
  "githubusercontent.com",
  // Gist and paste hosts
  "gist.github.com",
  "pastebin.com",
  "paste.ee",
  "hastebin.com",
  "dpaste.org",
  // Object storage
  "amazonaws.com",
  "storage.googleapis.com",
  "blob.core.windows.net",
  "r2.dev",
  "digitaloceanspaces.com",
  "backblazeb2.com",
  // Static-site hosts
  "github.io",
  "gitlab.io",
  "pages.dev",
  "netlify.app",
  "vercel.app",
  "workers.dev",
];

/** True when `host` is a user-published host or a subdomain of one. */
export function isUserPublishedHost(host: string): boolean {
  const h = normalizeHost(host);
  return USER_PUBLISHED_HOSTS.some((d) => h === d || h.endsWith(`.${d}`));
}
