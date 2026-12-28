import type { StorageClient, WashConfig } from './types.ts';

export interface SettleResult {
  targetDate: string;
  stores: number;
  processedCycles: number;
}

// 夜结：汇总前一天各门店的应收。
export async function runNightlySettle(storage: StorageClient, cfg: WashConfig, now: Date): Promise<SettleResult> {
  const target = new Date(now.getTime() - 86400000).toISOString().slice(0, 10);
  const cycles = await storage.listEntities('cycles');
  const matching = cycles.filter((c) => c.settleDate === target);
  const storeIds = new Set<string>();
  let processed = 0;
  for (const c of matching) {
    storeIds.add(c.storeId);
    const existing = await storage.getEntity('settlements', c.storeId, target);
    const totalCents = Number((existing && existing.totalCents) || 0) + Number(c.payableCents || 0);
    const cycleCount = Number((existing && existing.cycleCount) || 0) + 1;
    await storage.upsertEntity('settlements', {
      pk: c.storeId,
      rk: target,
      totalCents: totalCents,
      cycleCount: cycleCount,
      targetDate: target,
      settledAt: now.toISOString()
    });
    processed++;
  }
  return { targetDate: target, stores: storeIds.size, processedCycles: processed };
}
