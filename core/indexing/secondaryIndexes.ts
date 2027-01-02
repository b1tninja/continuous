import type { DatabaseConnection } from "./refreshIndex";

const SECONDARY_INDEXES = {
  chunks:
    "CREATE INDEX IF NOT EXISTS idx_chunks_cacheKey_path ON chunks (cacheKey, path)",
  lance_db_cache:
    "CREATE INDEX IF NOT EXISTS idx_lance_db_cache_cacheKey ON lance_db_cache (cacheKey)",
  code_snippets:
    "CREATE INDEX IF NOT EXISTS idx_code_snippets_path_cacheKey ON code_snippets (path, cacheKey)",
  code_snippets_tags:
    "CREATE INDEX IF NOT EXISTS idx_code_snippets_tags_snippetId ON code_snippets_tags (snippetId, tag)",
};

/**
 * Create the index that serves the per-file lookups on `table`. Safe to call
 * any number of times. Call it from the indexing job only: on a large
 * existing database the first call takes a while, and opening the database
 * for a search must stay quick.
 */
export async function ensureSecondaryIndex(
  db: DatabaseConnection,
  table: keyof typeof SECONDARY_INDEXES,
): Promise<void> {
  try {
    await db.exec(SECONDARY_INDEXES[table]);
  } catch (e) {
    // Indexing works without it, only slower
    console.warn(`Could not create the index on ${table}: ${e}`);
  }
}
