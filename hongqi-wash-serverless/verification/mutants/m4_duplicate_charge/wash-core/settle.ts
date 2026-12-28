import type { StorageClient, WashConfig } from './types.ts';
import { dateKeyInTimeZone } from './cycle-key.ts';

export interface SettleResult {
  targetDate: string;
  stores: number;
  processedCycles: number;
}

const BATCH_SIZE = 20;

async function upsertWithRetry(storage: StorageClient, table: string, entity: any, etag?: string): Promise<any> {
  if (etag === undefined) return await storage.upsertEntity(table, entity);
  try {
    return await storage.upsertEntity(table, entity, etag);
  } catch (e: any) {
    if (e && e.code === 'PRECONDITION') {
      const current = await storage.getEntity(table, entity.pk, entity.rk);
      if (!current) return await storage.upsertEntity(table, entity);
      const { etag: currentEtag, ...rest } = current;
      return await storage.upsertEntity(table, { ...rest, ...entity }, currentEtag);
    }
    throw e;
  }
}

// 夜结：按门店+日期分片，周期键与游标落检查点，重跑续跑且不重记。
export async function runNightlySettle(storage: StorageClient, cfg: WashConfig, now: Date): Promise<SettleResult> {
  const target = dateKeyInTimeZone(new Date(now.getTime() - 86400000), cfg.timeZone);
  const stores = await storage.listEntities('stores');
  let processedTotal = 0;
  for (const store of stores) {
    const storeId = String(store.pk);
    const cycles = await storage.listEntities('cycles', storeId);
    const matching = cycles
      .filter((c) => c.settleDate === target && c.status !== 'denied')
      .sort((a, b) => (String(a.rk) < String(b.rk) ? -1 : String(a.rk) > String(b.rk) ? 1 : 0));
    const checkpoint = await storage.getEntity('checkpoints', storeId, target);
    if (checkpoint && checkpoint.done) continue;
    let cursor = checkpoint ? Number(checkpoint.cursor || 0) : 0;
    let totalCents = checkpoint ? Number(checkpoint.totalCents || 0) : 0;
    let cycleCount = checkpoint ? Number(checkpoint.cycleCount || 0) : 0;
    let checkpointEtag = checkpoint ? checkpoint.etag : undefined;
    let localProcessed = 0;
    while (cursor < matching.length) {
      const batch = matching.slice(cursor, cursor + BATCH_SIZE);
      for (const c of batch) {
        totalCents += Number(c.payableCents || 0);
        cycleCount += 1;
      }
      cursor += batch.length;
      localProcessed += batch.length;
      const saved = await upsertWithRetry(storage, 'checkpoints', {
        pk: storeId, rk: target, cursor: cursor, totalCents: totalCents, cycleCount: cycleCount,
        done: false, updatedAt: now.toISOString()
      }, checkpointEtag);
      checkpointEtag = saved.etag;
    }
    await upsertWithRetry(storage, 'settlements', {
      pk: storeId, rk: target, totalCents: totalCents, cycleCount: cycleCount,
      targetDate: target, settledAt: now.toISOString(), done: true
    });
    await upsertWithRetry(storage, 'checkpoints', {
      pk: storeId, rk: target, cursor: cursor, totalCents: totalCents, cycleCount: cycleCount,
      done: true, updatedAt: now.toISOString()
    }, checkpointEtag);
    processedTotal += localProcessed;
  }
  return { targetDate: target, stores: stores.length, processedCycles: processedTotal };
}
