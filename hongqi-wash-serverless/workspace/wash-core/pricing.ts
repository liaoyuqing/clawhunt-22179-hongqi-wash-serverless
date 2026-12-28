import type { WashConfig } from './types.ts';

export const WASHER_UNIT_CENTS = 8;
export const DRYER_UNIT_CENTS = 10;

export interface ChargeBreakdown {
  billableMinutes: number;
  grossCents: number;
  discountCents: number;
  payableCents: number;
  isNight: boolean;
}

export function localHour(date: Date, timeZone: string): number {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: timeZone,
    hour: '2-digit',
    hourCycle: 'h23'
  }).formatToParts(date);
  const hit = parts.find((p) => p.type === 'hour');
  const hour = hit ? Number(hit.value) : 0;
  return hour === 24 ? 0 : hour;
}

export function computeCharge(input: { kind: string; minutes: number; startedAt: Date }, cfg: WashConfig): ChargeBreakdown {
  const minutes = Math.max(0, Math.floor(input.minutes));
  const free = input.kind === 'dryer' ? Math.min(minutes, cfg.dryFreeMinutes) : 0;
  const billableMinutes = minutes - free;
  const unit = input.kind === 'dryer' ? DRYER_UNIT_CENTS : WASHER_UNIT_CENTS;
  const grossCents = billableMinutes * unit;
  const hour = localHour(input.startedAt, cfg.timeZone);
  const isNight = hour >= 22 || hour < 6;
  const discountCents = isNight ? Math.round((grossCents * cfg.nightDiscountPct) / 100) : 0;
  return {
    billableMinutes: billableMinutes,
    grossCents: grossCents,
    discountCents: discountCents,
    payableCents: grossCents - discountCents,
    isNight: isNight
  };
}
