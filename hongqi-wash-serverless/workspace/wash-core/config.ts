import type { WashConfig } from './types.ts';

// App settings are read here. Values that are absent fall back to the defaults
// that the previous maintainer left in code.
export function loadConfig(settings: Record<string, string | undefined>): WashConfig {
  const dry = Number(settings.DRY_FREE_MINUTES === undefined ? 15 : settings.DRY_FREE_MINUTES);
  const night = Number(settings.NIGHT_DISCOUNT_PCT === undefined ? 0 : settings.NIGHT_DISCOUNT_PCT);
  const tz = settings.WEBSITE_TIME_ZONE === undefined || settings.WEBSITE_TIME_ZONE === '' ? 'UTC' : String(settings.WEBSITE_TIME_ZONE);
  return {
    dryFreeMinutes: Number.isFinite(dry) ? dry : 15,
    nightDiscountPct: Number.isFinite(night) ? night : 0,
    timeZone: tz
  };
}
