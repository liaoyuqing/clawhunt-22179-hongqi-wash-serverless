import type { StorageClient, WashConfig } from './types.ts';
import { dateKeyInTimeZone } from './cycle-key.ts';

export interface SettleResult { targetDate: string; stores: number; processedCycles: number; }

// Mutation: adds this run's totals on top of whatever settlement row already exists.
export async function runNightlySettle(storage: StorageClient, cfg: WashConfig, now: Date): Promise<SettleResult> {
  const target = dateKeyInTimeZone(new Date(now.getTime() - 86400000), cfg.timeZone);
  const stores = await storage.listEntities('stores');
  let processed = 0;
  for (const store of stores) {
    const storeId = String(store.pk);
    const cycles = await storage.listEntities('cycles', storeId);
    const matching = cycles.filter((c) => c.settleDate === target && c.status !== 'denied');
    if (matching.length === 0) continue;
    const existing = await storage.getEntity('settlements', storeId, target);
    let totalCents = Number((existing && existing.totalCents) || 0);
    let cycleCount = Number((existing && existing.cycleCount) || 0);
    for (const c of matching) {
      totalCents += Number(c.payableCents || 0);
      cycleCount += 1;
    }
    await storage.upsertEntity('settlements', {
      pk: storeId, rk: target, totalCents: totalCents, cycleCount: cycleCount,
      targetDate: target, settledAt: now.toISOString(), done: true
    });
    await storage.upsertEntity('checkpoints', {
      pk: storeId, rk: target, cursor: matching.length, totalCents: totalCents, cycleCount: cycleCount,
      done: true, updatedAt: now.toISOString()
    });
    processed += matching.length;
  }
  return { targetDate: target, stores: stores.length, processedCycles: processed };
}
