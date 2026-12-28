import type { StorageClient } from './types.ts';

export interface DeductionInput {
  cycleId: string;
  memberId: string;
  storeId: string;
}

export interface DeductionResult {
  deducted: boolean;
  duplicate: boolean;
  balanceUses?: number;
}

const MAX_ETAG_ATTEMPTS = 25;

// 次卡账本：以 cycleId 条件插入唯一扣次行，余额按 ETag 重试累加，重复投递返回原结果。
export async function applyDeduction(storage: StorageClient, input: DeductionInput, now: Date): Promise<DeductionResult> {
  const cycle = await storage.getEntity('cycles', input.storeId, input.cycleId);
  if (!cycle) throw new Error('cycle not found: ' + input.cycleId);

  const existing = await storage.getEntity('cycleDeduct', 'cycle', input.cycleId);
  if (existing) {
    return { deducted: existing.deducted === 1, duplicate: true, balanceUses: existing.balanceUses };
  }
  try {
    await storage.insertEntity('cycleDeduct', {
      pk: 'cycle', rk: input.cycleId, memberId: input.memberId, storeId: input.storeId,
      deducted: 0, status: 'pending', claimedAt: now.toISOString()
    });
  } catch (e: any) {
    if (e && e.code === 'CONFLICT') {
      const row = await storage.getEntity('cycleDeduct', 'cycle', input.cycleId);
      return { deducted: row ? row.deducted === 1 : false, duplicate: true, balanceUses: row ? row.balanceUses : undefined };
    }
    throw e;
  }

  let deducted = false;
  let balanceUses = 0;
  let updated = false;
  for (let attempt = 0; attempt < MAX_ETAG_ATTEMPTS; attempt++) {
    const member = await storage.getEntity('members', input.memberId, 'meta');
    if (!member) throw new Error('member not found: ' + input.memberId);
    const { etag, ...rest } = member;
    if (Number(member.balanceUses || 0) < 1) {
      deducted = false;
      balanceUses = Number(member.balanceUses || 0);
      updated = true;
      break;
    }
    const next = { ...rest, balanceUses: Number(member.balanceUses) - 1 };
    try {
      await storage.upsertEntity('members', next, etag);
      deducted = true;
      balanceUses = next.balanceUses;
      updated = true;
      break;
    } catch (e: any) {
      if (e && e.code === 'PRECONDITION') continue;
      throw e;
    }
  }
  if (!updated) throw new Error('balance update contention exhausted for ' + input.memberId);

  await storage.upsertEntity('cycleDeduct', {
    pk: 'cycle', rk: input.cycleId, memberId: input.memberId, storeId: input.storeId,
    deducted: deducted ? 1 : 0, status: 'done', balanceUses: balanceUses, completedAt: now.toISOString()
  });
  const fresh = await storage.getEntity('cycles', input.storeId, input.cycleId);
  if (fresh) {
    const { etag: cycleEtag, ...cycleRest } = fresh;
    await storage.upsertEntity('cycles', {
      ...cycleRest, status: deducted ? 'finished' : 'denied',
      finishedAt: now.toISOString(), deductedUses: deducted ? 1 : 0
    });
  }
  return { deducted: deducted, duplicate: false, balanceUses: balanceUses };
}
