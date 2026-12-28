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

// Alternative idempotency strategy: claim the cycle row itself with an ETag
// transition (started -> processing) before touching the member balance.
export async function applyDeduction(storage: StorageClient, input: DeductionInput, now: Date): Promise<DeductionResult> {
  const cycle = await storage.getEntity('cycles', input.storeId, input.cycleId);
  if (!cycle) throw new Error('cycle not found: ' + input.cycleId);
  const done = await storage.getEntity('cycleDeduct', 'cycle', input.cycleId);
  if (done) {
    return { deducted: done.deducted === 1, duplicate: true, balanceUses: done.balanceUses };
  }
  if (cycle.status === 'finished' || cycle.status === 'denied' || cycle.status === 'processing') {
    return { deducted: false, duplicate: true, balanceUses: undefined };
  }
  const { etag, ...rest } = cycle;
  try {
    await storage.upsertEntity('cycles', { ...rest, status: 'processing', claimedAt: now.toISOString() }, etag);
  } catch (e: any) {
    if (e && e.code === 'PRECONDITION') return { deducted: false, duplicate: true };
    throw e;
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
    const { etag: memberEtag, ...memberRest } = member;
    if (Number(member.balanceUses || 0) < 1) {
      deducted = false;
      balanceUses = Number(member.balanceUses || 0);
      updated = true;
      break;
    }
    const next = { ...memberRest, balanceUses: Number(member.balanceUses) - 1 };
    try {
      await storage.upsertEntity('members', next, memberEtag);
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
    const { etag: freshEtag, ...freshRest } = fresh;
    await storage.upsertEntity('cycles', {
      ...freshRest, status: deducted ? 'finished' : 'denied',
      finishedAt: now.toISOString(), deductedUses: deducted ? 1 : 0
    });
  }
  return { deducted: deducted, duplicate: false, balanceUses: balanceUses };
}
