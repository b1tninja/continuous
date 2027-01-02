/** Above this many queued files one full refresh is cheaper than one each. */
export const MAX_QUEUED_EDITS = 50;

export interface PausedEditsHost {
  isPaused(): boolean;
  /** True while another indexing job runs; `drain` is called when it ends. */
  isBusy(): boolean;
  /** False when there is nothing to index any more. */
  isEnabled(): Promise<boolean>;
  exists(file: string): Promise<boolean>;
  refreshFiles(files: string[]): Promise<void>;
  refreshAll(): Promise<void>;
}

/**
 * Files changed while indexing was paused or busy, applied afterwards. Each
 * file is held once, and a file changed again while it is being applied is
 * held for another round.
 */
export class PausedEdits {
  private files = new Set<string>();
  private overflowed = false;
  private draining: Promise<void> | undefined;

  constructor(private readonly host: PausedEditsHost) {}

  /** Settles when the files being applied now are done. */
  get settled(): Promise<void> {
    return this.draining ?? Promise.resolve();
  }

  add(files: string[]): void {
    for (const file of files) {
      if (this.overflowed) return;
      this.files.add(file);
      if (this.files.size > MAX_QUEUED_EDITS) {
        this.overflowed = true;
        this.files.clear();
      }
    }
  }

  private get pending(): boolean {
    return this.overflowed || this.files.size > 0;
  }

  private get canRun(): boolean {
    return this.pending && !this.host.isPaused() && !this.host.isBusy();
  }

  drain(): void {
    if (this.draining || !this.canRun) return;
    this.draining = this.run()
      .catch((e) => console.warn(`Failed to index queued edits: ${e}`))
      .finally(() => {
        this.draining = undefined;
        this.drain();
      });
  }

  private async run(): Promise<void> {
    while (this.canRun) {
      const files = [...this.files];
      let all = this.overflowed;
      this.files.clear();
      this.overflowed = false;

      if (!(await this.host.isEnabled())) return;

      // A deleted file is only dropped from the index by a full refresh
      for (const file of files) {
        if (!(await this.host.exists(file).catch(() => false))) {
          all = true;
          break;
        }
      }

      if (this.host.isPaused() || this.host.isBusy()) {
        this.restore(files, all);
        return;
      }
      await (all ? this.host.refreshAll() : this.host.refreshFiles(files));
    }
  }

  private restore(files: string[], all: boolean): void {
    if (all) {
      this.overflowed = true;
      this.files.clear();
    } else {
      this.add(files);
    }
  }
}
