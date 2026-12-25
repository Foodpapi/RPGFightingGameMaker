/* =========================================================================
   CadenceV6 — Deterministic asynchronous asset/tile streaming
   -------------------------------------------------------------------------
   A small world-partitioned loader with priorities, cancellation, concurrency
   limits and least-recently-used eviction. This is application-level streaming;
   it does not claim virtual-texture or virtual-geometry hardware support.
   ========================================================================= */

export interface StreamTile {
  id: string;
  load: () => Promise<unknown> | unknown;
  unload?: (value: unknown) => void;
}

export interface StreamingOptions {
  maxConcurrent?: number;
  cacheSize?: number;
}

export interface LoadedTile {
  id: string;
  value: unknown;
  loadedAt: number;
  lastUsedAt: number;
}

interface PendingRequest {
  promise: Promise<unknown | null>;
  resolve: (value: unknown | null) => void;
  reject: (reason: unknown) => void;
}

/**
 * Loads requested tiles immediately, subject to `maxConcurrent`. Requested but
 * not yet active tiles form a priority queue. A cancelled request resolves to
 * null; a failed load rejects and can be retried by calling request again.
 */
export class TileStreamingManager {
  private readonly tiles = new Map<string, StreamTile>();
  private readonly loaded = new Map<string, LoadedTile>();
  private readonly loading = new Set<string>();
  private readonly active = new Set<string>();
  private readonly queue = new Map<string, number>();
  private readonly pending = new Map<string, PendingRequest>();
  private readonly cancelled = new Set<string>();
  private readonly maxConcurrent: number;
  private readonly cacheSize: number;
  private clock = 0;

  constructor(options: StreamingOptions = {}) {
    this.maxConcurrent = Math.max(1, Math.floor(options.maxConcurrent ?? 4));
    this.cacheSize = Math.max(1, Math.floor(options.cacheSize ?? 64));
  }

  register(tiles: Iterable<StreamTile>): void {
    for (const tile of tiles) this.tiles.set(tile.id, tile);
  }

  registerTile(tile: StreamTile): void { this.tiles.set(tile.id, tile); }
  has(id: string): boolean { return this.loaded.has(id); }
  get(id: string): unknown {
    const tile = this.loaded.get(id);
    if (tile) tile.lastUsedAt = ++this.clock;
    return tile?.value;
  }
  get activeCount(): number { return this.active.size; }
  get queuedCount(): number { return this.queue.size; }
  get cachedCount(): number { return this.loaded.size; }

  request(id: string, priority = 0): Promise<unknown | null> | null {
    const tile = this.tiles.get(id);
    if (!tile) return null;
    const cached = this.loaded.get(id);
    if (cached) {
      cached.lastUsedAt = ++this.clock;
      return Promise.resolve(cached.value);
    }
    const existing = this.pending.get(id);
    if (existing) return existing.promise;
    this.cancelled.delete(id);
    this.queue.set(id, Number.isFinite(priority) ? priority : 0);
    let resolveRequest!: (value: unknown | null) => void;
    let rejectRequest!: (reason: unknown) => void;
    const promise = new Promise<unknown | null>((resolve, reject) => {
      resolveRequest = resolve;
      rejectRequest = reject;
    });
    this.pending.set(id, { promise, resolve: resolveRequest, reject: rejectRequest });
    this.pump();
    return promise;
  }

  private pump(): void {
    while (this.active.size < this.maxConcurrent && this.queue.size > 0) {
      const next = [...this.queue.entries()]
        .sort((a, b) => b[1] - a[1])
        .find(([id]) => !this.loading.has(id) && this.tiles.has(id));
      if (!next) {
        // Stale queue entries can only remain after external mutation/cancel.
        for (const id of this.queue.keys()) if (!this.tiles.has(id) || this.loaded.has(id)) this.queue.delete(id);
        break;
      }
      const [id] = next;
      const tile = this.tiles.get(id);
      const request = this.pending.get(id);
      if (!tile || !request) { this.queue.delete(id); continue; }
      this.queue.delete(id);
      this.loading.add(id);
      this.active.add(id);
      Promise.resolve()
        .then(() => tile.load())
        .then((value) => {
          this.active.delete(id);
          this.loading.delete(id);
          const pending = this.pending.get(id);
          this.pending.delete(id);
          if (this.cancelled.has(id)) {
            this.cancelled.delete(id);
            try {
              if (tile.unload) tile.unload(value);
              else this.disposal(value);
            } catch { /* best effort cleanup */ }
            pending?.resolve(null);
          } else {
            const now = ++this.clock;
            this.loaded.set(id, { id, value, loadedAt: now, lastUsedAt: now });
            pending?.resolve(value);
            this.evict();
          }
          this.pump();
        })
        .catch((error: unknown) => {
          this.active.delete(id);
          this.loading.delete(id);
          const pending = this.pending.get(id);
          this.pending.delete(id);
          const wasCancelled = this.cancelled.has(id);
          this.cancelled.delete(id);
          if (wasCancelled) pending?.resolve(null);
          else pending?.reject(error);
          this.pump();
        });
    }
  }

  private disposal(value: unknown): void {
    if (typeof value === 'object' && value !== null && 'dispose' in value) {
      try { (value as { dispose?: () => void }).dispose?.(); } catch { /* best effort */ }
    }
  }

  private evict(): void {
    while (this.loaded.size > this.cacheSize) {
      const oldest = [...this.loaded.values()].sort((a, b) => a.lastUsedAt - b.lastUsedAt)[0];
      if (!oldest) break;
      this.loaded.delete(oldest.id);
      try { this.tiles.get(oldest.id)?.unload?.(oldest.value); } catch { /* keep streaming other tiles */ }
    }
  }

  cancel(id: string): boolean {
    if (!this.loading.has(id) && !this.queue.has(id)) return false;
    this.cancelled.add(id);
    if (this.queue.delete(id)) {
      const pending = this.pending.get(id);
      this.pending.delete(id);
      pending?.resolve(null);
      this.cancelled.delete(id);
    }
    return true;
  }

  unload(id: string): void {
    const tile = this.loaded.get(id);
    if (!tile) return;
    this.loaded.delete(id);
    try { this.tiles.get(id)?.unload?.(tile.value); } catch { /* optional cleanup */ }
  }

  clear(): void {
    for (const id of [...this.loaded.keys()]) this.unload(id);
    for (const id of this.queue.keys()) {
      this.queue.delete(id);
      this.pending.get(id)?.resolve(null);
      this.pending.delete(id);
    }
    for (const id of this.active) this.cancelled.add(id);
  }
}
