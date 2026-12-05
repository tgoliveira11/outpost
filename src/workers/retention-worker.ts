import type { CoreDeps } from "../application/context.js";
import { PurgeRetention, type PurgeReport } from "../application/purge-retention.js";

export interface RetentionWorkerOptions {
  /** Loop interval, ms. Default 1 hour. Retention is not latency-sensitive. */
  readonly intervalMs?: number;
}

/**
 * RetentionWorker — periodically enforces the retention/purge policy
 * (TDR §3.9). Like the send worker it offers both a long-running `start()`
 * loop and a single `tick()` for cron/route-handler deployments. It redacts or
 * deletes terminal, aged outbox rows, and deletes webhook rows older than the
 * same cutoff, so it is safe to run alongside the send worker.
 *
 * Loop lifecycle (`start` / `stop`) is serialized on this class only. A tick
 * already in flight is not cancelled by `stop()`, and a later `start()` does
 * not run a second tick while that work is pending. The next interval is always
 * armed with `setTimeout`, including `intervalMs` 0, so the loop yields.
 * `SendWorker` does not inherit this guarantee.
 */
export class RetentionWorker {
  private readonly purge: PurgeRetention;
  private running = false;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private inFlight = false;

  constructor(
    private readonly deps: CoreDeps,
    private readonly options: RetentionWorkerOptions = {},
  ) {
    this.purge = new PurgeRetention(deps);
  }

  async tick(): Promise<PurgeReport> {
    return this.purge.execute();
  }

  start(): void {
    if (this.running) return;
    this.running = true;
    void this.runLoopTick();
  }

  stop(): void {
    this.running = false;
    if (this.timer !== null) {
      clearTimeout(this.timer);
      this.timer = null;
    }
  }

  private intervalMs(): number {
    return this.options.intervalMs ?? 60 * 60 * 1000;
  }

  private async runLoopTick(): Promise<void> {
    if (this.inFlight) return;
    if (!this.running) return;
    this.inFlight = true;
    try {
      await this.tick();
    } catch (err) {
      this.deps.logger.log("error", "retention worker tick failed", {
        error: err instanceof Error ? err.message : String(err),
      });
    } finally {
      this.inFlight = false;
      if (this.running) {
        this.timer = setTimeout(() => {
          this.timer = null;
          void this.runLoopTick();
        }, this.intervalMs());
      }
    }
  }
}
