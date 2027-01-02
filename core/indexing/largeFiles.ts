import type { FileStatsMap, IndexingProgressUpdate } from "..";
import { directoryFilter } from "./directoryFilter";

/** Files larger than this are not indexed. */
export const MAX_INDEXED_FILE_MB = 5;
export const MAX_INDEXED_FILE_BYTES = MAX_INDEXED_FILE_MB * 1024 * 1024;

export function isTooLargeToIndex(size: number): boolean {
  return size > MAX_INDEXED_FILE_BYTES;
}

/** The files left out of the index for their size. */
export class SkippedLargeFiles {
  private files = new Set<string>();

  /** Replace what is known about every file below `directory`. */
  recordDirectory(directory: string, stats: FileStatsMap): void {
    const inside = directoryFilter(directory);
    for (const file of this.files) {
      if (inside(file)) this.files.delete(file);
    }
    this.recordFiles(stats);
  }

  recordFiles(stats: FileStatsMap): void {
    for (const [file, { size }] of Object.entries(stats)) {
      if (isTooLargeToIndex(size)) this.files.add(file);
      else this.files.delete(file);
    }
  }

  /** `update` with the count added, when any file was skipped. */
  annotate(update: IndexingProgressUpdate): IndexingProgressUpdate {
    const count = this.files.size;
    if (count === 0) return update;
    return {
      ...update,
      desc: `${update.desc} (skipped ${count} ${count === 1 ? "file" : "files"} over ${MAX_INDEXED_FILE_MB} MB)`,
      skippedLargeFiles: count,
    };
  }
}
