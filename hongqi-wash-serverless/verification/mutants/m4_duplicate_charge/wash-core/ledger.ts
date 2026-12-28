import type { StorageClient } from './types.ts';

export interface DeductionInput { cycleId: string; memberId: string; storeId: string; }
export interface DeductionResult { deducted: boolean; duplicate: boolean; balanceUses?: number; }

// Mutation: the unique insert conflict is swallowed and the balance is always decremented.
export async function applyDeduction(storage: StorageClient, input: DeductionInput, now: Date): Promise<DeductionResult> {
  const cycle = await storage.getEntity('cycles', input.storeId, input.cycleId);
  if (!cycle) throw new Error('cycle not found: ' + input.cycleId);
  try {
    await storage.insertEntity('cycleDeduct', {
      pk: 'cycle', rk: input.cycleId, memberId: input.memberId, storeId: input.storeId,
      deducted: 1, status: 'done', claimedAt: now.toISOString()
    });
  } catch (e: any) {
    if (!e || e.code !== 'CONFLICT') throw e;
  }
  let deducted = false;
  let balanceUses = 0;
  for (let attempt = 0; attempt < 25; attempt++) {
    const member = await storage.getEntity('members', input.memberId, 'meta');
    if (!member) throw new Error('member not found: ' + input.memberId);
    const { etag, ...rest } = member;
    if (Number(member.balanceUses || 0) < 1) {
      deducted = false;
      balanceUses = Number(member.balanceUses || 0);
      break;
    }
    const next = { ...rest, balanceUses: Number(member.balanceUses) - 1 };
    try {
      await storage.upsertEntity('members', next, etag);
      deducted = true;
      balanceUses = next.balanceUses;
      break;
    } catch (e: any) {
      if (e && e.code === 'PRECONDITION') continue;
      throw e;
    }
  }
  await storage.upsertEntity('cycleDeduct', {
    pk: 'cycle', rk: input.cycleId, memberId: input.memberId, storeId: input.storeId,
    deducted: deducted ? 1 : 0, status: 'done', balanceUses: balanceUses, completedAt: now.toISOString()
  });
  const fresh = await storage.getEntity('cycles', input.storeId, input.cycleId);
  if (fresh) {
    const { etag: freshEtag, ...freshRest } = fresh;
    await storage.upsertEntity('cycles', {
      ...freshRest, status: deducted ? 'finished' : 'denied',
      finishedAt: now.toISOString(), deductedUses: deducted ? 1 : 0
    });
  }
  return { deducted: deducted, duplicate: false, balanceUses: balanceUses };
}
