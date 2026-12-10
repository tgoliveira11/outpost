import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createOutpost } from "../src/index.js";
import { RetentionWorker } from "../src/workers/retention-worker.js";
import type { PurgeReport } from "../src/application/purge-retention.js";
import type { Logger } from "../src/ports/services.js";
import { FakeClock, FakeEmailProvider, inMemoryRepositories } from "../src/testing/index.js";

const HMAC_KEY = "test-key-at-least-16-bytes-long-aaaa";
const INTERVAL_MS = 1_000;

function makeDeps(logger?: Logger) {
  const clock = new FakeClock(new Date("2026-01-01T00:00:00.000Z"));
  const outpost = createOutpost({
    repositories: inMemoryRepositories(clock),
    providers: [new FakeEmailProvider()],
    recipientHmacKey: HMAC_KEY,
    clock,
    logger,
  });
  return outpost.deps;
}

class DeferredRetentionWorker extends RetentionWorker {
  executions = 0;
  private hold = Promise.resolve();
  private resolveHold: (() => void) | null = null;
  blocking = false;
  throwNext: Error | null = null;
  reenterOnTick = false;

  blockNext(): void {
    this.blocking = true;
    this.hold = new Promise<void>((resolve) => {
      this.resolveHold = resolve;
    });
  }

  release(): void {
    this.blocking = false;
    this.resolveHold?.();
    this.resolveHold = null;
  }

  async tick(): Promise<PurgeReport> {
    this.executions += 1;
    const err = this.throwNext;
    this.throwNext = null;
    if (this.reenterOnTick) {
      this.reenterOnTick = false;
      this.stop();
      this.start();
    }
    if (this.blocking) await this.hold;
    if (err) throw err;
    return { operationalProcessed: 0, inboxRedacted: 0, auditDeleted: 0, redacted: true };
  }
}

async function flush(): Promise<void> {
  await Promise.resolve();
  await Promise.resolve();
  await Promise.resolve();
}

describe("RetentionWorker start/stop while a tick is pending", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("does not start a second tick when stop() then start() happens during an in-flight tick", async () => {
    const worker = new DeferredRetentionWorker(makeDeps(), { intervalMs: INTERVAL_MS });
    worker.blockNext();
    worker.start();
    await flush();
    expect(worker.executions).toBe(1);

    worker.stop();
    worker.start();
    await flush();
    expect(worker.executions).toBe(1);

    worker.release();
    await flush();
    expect(worker.executions).toBe(1);

    await vi.advanceTimersByTimeAsync(INTERVAL_MS);
    await flush();
    expect(worker.executions).toBe(2);
    worker.stop();
  });

  it("keeps a single loop/timer after resume and ignores a duplicate start", async () => {
    const worker = new DeferredRetentionWorker(makeDeps(), { intervalMs: INTERVAL_MS });
    worker.blockNext();
    worker.start();
    worker.start();
    await flush();
    expect(worker.executions).toBe(1);

    worker.stop();
    worker.start();
    worker.start();
    worker.release();
    await flush();
    expect(worker.executions).toBe(1);

    await vi.advanceTimersByTimeAsync(INTERVAL_MS);
    await flush();
    expect(worker.executions).toBe(2);

    await vi.advanceTimersByTimeAsync(INTERVAL_MS);
    await flush();
    expect(worker.executions).toBe(3);
    worker.stop();
  });

  it("does not cancel an in-flight tick on stop, and does not start another while stopped", async () => {
    const worker = new DeferredRetentionWorker(makeDeps(), { intervalMs: INTERVAL_MS });
    worker.blockNext();
    worker.start();
    await flush();
    expect(worker.executions).toBe(1);

    worker.stop();
    worker.release();
    await flush();
    expect(worker.executions).toBe(1);

    await vi.advanceTimersByTimeAsync(INTERVAL_MS * 3);
    await flush();
    expect(worker.executions).toBe(1);
  });

  it("logs a tick error and resumes a single loop after start", async () => {
    const logged: string[] = [];
    const logger: Logger = {
      log(level, message) {
        logged.push(`${level}:${message}`);
      },
    };
    const worker = new DeferredRetentionWorker(makeDeps(logger), { intervalMs: INTERVAL_MS });

    worker.blockNext();
    worker.throwNext = new Error("synthetic tick failure");
    worker.start();
    await flush();
    worker.release();
    await flush();
    expect(worker.executions).toBe(1);
    expect(logged.some((line) => line.includes("retention worker tick failed"))).toBe(true);

    await vi.advanceTimersByTimeAsync(INTERVAL_MS);
    await flush();
    expect(worker.executions).toBe(2);
    worker.stop();
  });

  it("yields on intervalMs 0 via setTimeout without runAll", async () => {
    const worker = new DeferredRetentionWorker(makeDeps(), { intervalMs: 0 });
    worker.start();
    await flush();
    expect(worker.executions).toBe(1);
    expect(vi.getTimerCount()).toBeGreaterThan(0);

    await vi.advanceTimersByTimeAsync(0);
    await flush();
    expect(worker.executions).toBe(2);
    worker.stop();
  });

  it("ignores stop/start reentry from tick() before the first await", async () => {
    const worker = new DeferredRetentionWorker(makeDeps(), { intervalMs: INTERVAL_MS });
    worker.blockNext();
    worker.reenterOnTick = true;
    worker.start();
    await flush();
    expect(worker.executions).toBe(1);

    worker.release();
    await flush();
    expect(worker.executions).toBe(1);

    await vi.advanceTimersByTimeAsync(INTERVAL_MS);
    await flush();
    expect(worker.executions).toBe(2);
    worker.stop();
  });
});
