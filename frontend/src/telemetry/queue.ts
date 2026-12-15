import { LIMITS, type TelemetryEvent } from "./schema.ts";

const size = (e: TelemetryEvent) => JSON.stringify(e).length + 1;

/** Takes the next batch off the front: at most 20 events and 8 KB of them (the envelope has its own allowance). Too-large single events are dropped. */
export function takeBatch(queue: TelemetryEvent[]): TelemetryEvent[] {
  const batch: TelemetryEvent[] = [];
  let bytes = 0;
  const room = LIMITS.batchBytes - LIMITS.envelopeBytes;
  while (queue.length && batch.length < LIMITS.batchEvents) {
    const n = size(queue[0]!);
    if (n > room) { queue.shift(); continue; }
    if (bytes + n > room) break;
    bytes += n; batch.push(queue.shift()!);
  }
  return batch;
}

/** When to try again after `failures` failures in a row: 10 s, 20 s, 40 s… up to 5 minutes. */
export const backoffMs = (failures: number) => Math.min(300_000, LIMITS.flushMs * 2 ** Math.max(0, failures - 1));

/** Keeps the newest events when the queue is over its cap, so a long outage cannot grow memory. */
export function capQueue(queue: TelemetryEvent[]) { if (queue.length > LIMITS.queueCap) queue.splice(0, queue.length - LIMITS.queueCap); }
