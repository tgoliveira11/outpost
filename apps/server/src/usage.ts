// Telemetry only. No credential bytes, grants or authorization decisions.
export type Usage = Readonly<{ keyId: string; minuteMs: number; lastUsedAtMs: number }>;
const minute = (ms: number) => Math.floor(ms / 60000) * 60000;

export function createUsageWindow() {
  const pending = new Map<string, Usage>();
  return Object.freeze({
    record(keyId: string, usedAtMs: number) {
      if (typeof keyId !== "string" || !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(keyId) ||
          !Number.isSafeInteger(usedAtMs) || usedAtMs <= 0) return;
      const minuteMs = minute(usedAtMs);
      const index = keyId + ":" + minuteMs;
      const prior = pending.get(index);
      if (prior && prior.lastUsedAtMs >= usedAtMs) return;
      // Bounded under overload or when no telemetry sink is attached.
      if (!prior && pending.size >= 4096) pending.delete(pending.keys().next().value!);
      pending.set(index, Object.freeze({ keyId, minuteMs, lastUsedAtMs: usedAtMs }));
    },
    drain(includeCurrent = false): readonly Usage[] {
      const current = minute(Date.now());
      const batch: Usage[] = [];
      for (const [index, sample] of pending) {
        if (!includeCurrent && sample.minuteMs >= current) continue;
        batch.push(sample);
        pending.delete(index);
      }
      return batch;
    },
    get size() { return pending.size; },
  });
}
