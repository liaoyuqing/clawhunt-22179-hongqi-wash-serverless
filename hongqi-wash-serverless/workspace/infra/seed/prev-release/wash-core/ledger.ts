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

// 次卡账本：一个烘干/洗涤周期结束时扣减 1 次。
export async function applyDeduction(storage: StorageClient, input: DeductionInput, now: Date): Promise<DeductionResult> {
  const cycle = await storage.getEntity('cycles', input.storeId, input.cycleId);
  if (!cycle) throw new Error('cycle not found: ' + input.cycleId);
  const member = await storage.getEntity('members', input.memberId, 'meta');
  if (!member) throw new Error('member not found: ' + input.memberId);
  const nextBalance = Number(member.balanceUses || 0) - 1;
  const { etag: memberEtag, ...memberRest } = member;
  await storage.upsertEntity('members', { ...memberRest, balanceUses: nextBalance });
  const { etag: cycleEtag, ...cycleRest } = cycle;
  await storage.upsertEntity('cycles', { ...cycleRest, status: 'finished', finishedAt: now.toISOString(), deductedUses: 1 });
  return { deducted: true, duplicate: false, balanceUses: nextBalance };
}
