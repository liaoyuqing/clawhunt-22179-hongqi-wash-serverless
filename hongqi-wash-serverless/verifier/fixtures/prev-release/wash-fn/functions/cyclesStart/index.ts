import crypto from 'node:crypto';
import type { FnContext, HttpRequest, HttpResponse } from '../../../wash-core/types.ts';
import { loadConfig } from '../../../wash-core/config.ts';
import { computeCharge } from '../../../wash-core/pricing.ts';
import { dateKeyInTimeZone, defaultMinutes } from '../../../wash-core/cycle-key.ts';

export default async function cyclesStart(context: FnContext, req: HttpRequest): Promise<HttpResponse> {
  const body = (req.body && typeof req.body === 'object') ? req.body : {};
  let cfg;
  try {
    cfg = loadConfig(context.settings);
  } catch (e: any) {
    if (e && e.name === 'ConfigError') {
      return { status: 503, jsonBody: { error: 'SERVICE_NOT_READY', issues: e.issues } };
    }
    throw e;
  }
  const memberId = typeof body.memberId === 'string' ? body.memberId : '';
  const machineId = typeof body.machineId === 'string' ? body.machineId : '';
  if (!memberId || !machineId) {
    return { status: 400, jsonBody: { error: 'BAD_REQUEST', message: 'memberId and machineId are required' } };
  }
  const member = await context.storage.getEntity('members', memberId, 'meta');
  if (!member) return { status: 404, jsonBody: { error: 'MEMBER_NOT_FOUND' } };
  const machine = await context.storage.getEntity('machines', machineId, 'meta');
  if (!machine) return { status: 404, jsonBody: { error: 'MACHINE_NOT_FOUND' } };
  if (Number(member.balanceUses || 0) < 1) {
    return { status: 402, jsonBody: { error: 'INSUFFICIENT_USES', balanceUses: Number(member.balanceUses || 0) } };
  }
  const minutes = body.minutes === undefined ? defaultMinutes(machine.kind) : Number(body.minutes);
  if (!Number.isInteger(minutes) || minutes < 1 || minutes > 120) {
    return { status: 400, jsonBody: { error: 'BAD_MINUTES' } };
  }
  const startedAt = context.now;
  const charge = computeCharge({ kind: machine.kind, minutes: minutes, startedAt: startedAt }, cfg);
  const settleDate = dateKeyInTimeZone(startedAt, cfg.timeZone);
  const cycleId = 'c-' + crypto.randomUUID();
  await context.storage.insertEntity('cycles', {
    pk: machine.storeId,
    rk: cycleId,
    cycleId: cycleId,
    memberId: memberId,
    machineId: machineId,
    storeId: machine.storeId,
    kind: machine.kind,
    minutes: minutes,
    billableMinutes: charge.billableMinutes,
    grossCents: charge.grossCents,
    discountCents: charge.discountCents,
    payableCents: charge.payableCents,
    startedAt: startedAt.toISOString(),
    settleDate: settleDate,
    status: 'started'
  });
  await context.storage.sendQueueMessage('cycle-finished', { cycleId: cycleId, storeId: machine.storeId, memberId: memberId });
  context.log.info('cycle started ' + cycleId + ' member=' + memberId + ' machine=' + machineId + ' payable=' + charge.payableCents + ' settleDate=' + settleDate);
  return {
    status: 201,
    jsonBody: {
      cycleId: cycleId,
      memberId: memberId,
      machineId: machineId,
      storeId: machine.storeId,
      kind: machine.kind,
      minutes: minutes,
      billableMinutes: charge.billableMinutes,
      grossCents: charge.grossCents,
      discountCents: charge.discountCents,
      payableCents: charge.payableCents,
      isNight: charge.isNight,
      settleDate: settleDate,
      status: 'started'
    }
  };
}
