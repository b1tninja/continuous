import type { BranchAndDir } from "..";

/**
 * A SQL condition that keeps the rows of `code_snippets` belonging to one of
 * `tags` (a workspace folder on one branch).
 *
 * Membership is read from `tag_catalog`, the indexer's own record of which
 * version of each file a branch holds, so there is one record to trust.
 * `code_snippets_tags` is still wrong in databases written earlier: tagging a
 * file for a second branch replaced its snippet rows and cut the first branch
 * loose, and untagging a file released only its first snippet.
 */
export function snippetTagFilter(
  tags: BranchAndDir[],
  artifactId: string,
): { sql: string; params: string[] } {
  if (tags.length === 0) {
    return { sql: "0", params: [] };
  }
  const one = `EXISTS (SELECT 1 FROM tag_catalog
      WHERE tag_catalog.dir = ? AND tag_catalog.branch = ?
        AND tag_catalog.artifactId = ?
        AND tag_catalog.path = code_snippets.path
        AND tag_catalog.cacheKey = code_snippets.cacheKey)`;
  return {
    sql: `(${tags.map(() => one).join(" OR ")})`,
    params: tags.flatMap((t) => [t.directory, t.branch, artifactId]),
  };
}
