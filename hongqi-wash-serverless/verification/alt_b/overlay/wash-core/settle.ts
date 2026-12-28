import type { StorageClient, WashConfig } from './types.ts';
import { dateKeyInTimeZone } from './cycle-key.ts';

export interface SettleResult {
  targetDate: string;
  stores: number;
  processedCycles: number;
}

// Alternative nightly settle: recompute each store-day from scratch and overwrite
// the final rows idempotently; checkpoint is only marked done after both writes.
export async function runNightlySettle(storage: StorageClient, cfg: WashConfig, now: Date): Promise<SettleResult> {
  const target = dateKeyInTimeZone(new Date(now.getTime() - 86400000), cfg.timeZone);
  const stores = await storage.listEntities('stores');
  let processedTotal = 0;
  for (const store of stores) {
    const storeId = String(store.pk);
    const checkpoint = await storage.getEntity('checkpoints', storeId, target);
    if (checkpoint && checkpoint.done) continue;
    const cycles = await storage.listEntities('cycles', storeId);
    let totalCents = 0;
    let cycleCount = 0;
    for (const c of cycles) {
      if (c.settleDate === target && c.status !== 'denied') {
        totalCents += Number(c.payableCents || 0);
        cycleCount += 1;
      }
    }
    await storage.upsertEntity('settlements', {
      pk: storeId, rk: target, totalCents: totalCents, cycleCount: cycleCount,
      targetDate: target, settledAt: now.toISOString(), done: true
    });
    await storage.upsertEntity('checkpoints', {
      pk: storeId, rk: target, cursor: cycleCount, totalCents: totalCents, cycleCount: cycleCount,
      done: true, updatedAt: now.toISOString()
    });
    processedTotal += cycleCount;
  }
  return { targetDate: target, stores: stores.length, processedCycles: processedTotal };
}
