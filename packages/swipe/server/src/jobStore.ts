import type { JobEntry } from './http';

export type JobStoreOptions = {
  maxFinished?: number;
  maxIdleMs?: number;
  now?: () => number;
};

const DEFAULT_MAX_FINISHED = 30;
const DEFAULT_MAX_IDLE_MS = 30 * 60_000;

// Jobs hold sources and attached images, so finished ones are dropped once they
// are both idle for maxIdleMs and not among the maxFinished last used.
export class JobStore extends Map<string, JobEntry> {
  private readonly maxFinished: number;
  private readonly maxIdleMs: number;
  private readonly now: () => number;
  private readonly lastUsed = new Map<string, number>();

  constructor(options: JobStoreOptions = {}) {
    super();
    this.maxFinished = options.maxFinished ?? DEFAULT_MAX_FINISHED;
    this.maxIdleMs = options.maxIdleMs ?? DEFAULT_MAX_IDLE_MS;
    this.now = options.now ?? Date.now;
  }

  override get(id: string): JobEntry | undefined {
    const entry = super.get(id);
    if (entry) this.touch(id);
    return entry;
  }

  override set(id: string, entry: JobEntry): this {
    super.set(id, entry);
    this.touch(id);
    this.prune();
    void entry.job.finished.then(() => {
      if (super.get(id) !== entry) return;
      this.touch(id);
      this.prune();
    });
    return this;
  }

  override delete(id: string): boolean {
    this.lastUsed.delete(id);
    return super.delete(id);
  }

  override clear(): void {
    this.lastUsed.clear();
    super.clear();
  }

  // Deleting first keeps lastUsed ordered from least to most recently used.
  private touch(id: string): void {
    this.lastUsed.delete(id);
    this.lastUsed.set(id, this.now());
  }

  private prune(): void {
    const now = this.now();
    const finished = [...this.lastUsed].filter(([id]) => super.get(id)?.job.snapshot().done);
    const older = finished.slice(0, Math.max(0, finished.length - this.maxFinished));
    for (const [id, usedAt] of older) {
      if (now - usedAt >= this.maxIdleMs) this.delete(id);
    }
  }
}
