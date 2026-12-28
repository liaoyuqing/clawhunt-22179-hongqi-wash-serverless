import type { FnContext, HttpResponse } from '../../../wash-core/types.ts';
import { applyDeduction } from '../../../wash-core/ledger.ts';

export default async function onCycleFinished(context: FnContext, message: any): Promise<HttpResponse> {
  const msg = (message && typeof message === 'object') ? message : null;
  if (!msg || typeof msg.cycleId !== 'string' || typeof msg.memberId !== 'string' || typeof msg.storeId !== 'string') {
    throw new Error('invalid queue message');
  }
  const cycle = await context.storage.getEntity('cycles', msg.storeId, msg.cycleId);
  if (!cycle) throw new Error('cycle not found: ' + msg.cycleId);
  if (cycle.memberId !== msg.memberId) throw new Error('member mismatch for cycle ' + msg.cycleId);
  const result = await applyDeduction(context.storage, { cycleId: msg.cycleId, memberId: msg.memberId, storeId: msg.storeId }, context.now);
  context.log.info('cycle finished ' + msg.cycleId + ' deducted=' + result.deducted + ' duplicate=' + result.duplicate + ' balance=' + result.balanceUses);
  return { status: 200 };
}
