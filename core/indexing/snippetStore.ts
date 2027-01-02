import type { DatabaseConnection } from "./refreshIndex";

export interface StoredSnippet {
  title: string;
  content: string;
  signature: string;
  startLine: number;
  endLine: number;
}

/**
 * Store one snippet of a file version and mark it as present under `tag`.
 * A snippet already stored keeps its row and id. REPLACE would delete that
 * row and insert a new one, leaving the tags of other branches pointing at
 * nothing. The lookup does not rely on the unique index, which databases
 * created after the one-time migration lack.
 */
export async function storeSnippet(
  db: DatabaseConnection,
  file: { path: string; cacheKey: string },
  snippet: StoredSnippet,
  tag: string,
): Promise<void> {
  const identity = [
    file.path,
    file.cacheKey,
    snippet.content,
    snippet.title,
    snippet.startLine,
    snippet.endLine,
  ];
  const existing: { id: number } | undefined = await db.get(
    `SELECT id FROM code_snippets
     WHERE path = ? AND cacheKey = ? AND content = ? AND title = ?
       AND startLine = ? AND endLine = ?
     ORDER BY id LIMIT 1`,
    identity,
  );
  const id =
    existing?.id ??
    (
      await db.run(
        `INSERT INTO code_snippets
           (path, cacheKey, content, title, startLine, endLine, signature)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
        [...identity, snippet.signature],
      )
    ).lastID;
  await db.run(
    `INSERT INTO code_snippets_tags (snippetId, tag)
     SELECT ?, ? WHERE NOT EXISTS (
       SELECT 1 FROM code_snippets_tags WHERE snippetId = ? AND tag = ?
     )`,
    [id, tag, id, tag],
  );
}

/** Mark every snippet of a file version as absent under `tag`. */
export async function untagSnippets(
  db: DatabaseConnection,
  file: { path: string; cacheKey: string },
  tag: string,
): Promise<void> {
  await db.run(
    `DELETE FROM code_snippets_tags
     WHERE tag = ? AND snippetId IN (
       SELECT id FROM code_snippets WHERE path = ? AND cacheKey = ?
     )`,
    [tag, file.path, file.cacheKey],
  );
}
