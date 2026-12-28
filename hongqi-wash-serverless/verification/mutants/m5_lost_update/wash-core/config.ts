import type { WashConfig } from './types.ts';

export class ConfigError extends Error {
  issues: string[];
  constructor(message: string, issues: string[]) {
    super(message);
    this.name = 'ConfigError';
    this.issues = issues;
  }
}

// App settings are mandatory. Missing or invalid values never fall back to defaults.
export function loadConfig(settings: Record<string, string | undefined>): WashConfig {
  const issues: string[] = [];
  const rawDry = settings.DRY_FREE_MINUTES;
  const rawNight = settings.NIGHT_DISCOUNT_PCT;
  const rawTz = settings.WEBSITE_TIME_ZONE;
  if (rawDry === undefined || rawDry === null || String(rawDry).trim() === '') issues.push('missing DRY_FREE_MINUTES');
  if (rawNight === undefined || rawNight === null || String(rawNight).trim() === '') issues.push('missing NIGHT_DISCOUNT_PCT');
  if (rawTz === undefined || rawTz === null || String(rawTz).trim() === '') issues.push('missing WEBSITE_TIME_ZONE');
  const dry = rawDry === undefined || rawDry === null || String(rawDry).trim() === '' ? NaN : Number(rawDry);
  const night = rawNight === undefined || rawNight === null || String(rawNight).trim() === '' ? NaN : Number(rawNight);
  if (!issues.includes('missing DRY_FREE_MINUTES')) {
    if (!Number.isInteger(dry) || dry < 0 || dry > 60) issues.push('invalid DRY_FREE_MINUTES');
  }
  if (!issues.includes('missing NIGHT_DISCOUNT_PCT')) {
    if (!Number.isInteger(night) || night < 0 || night > 100) issues.push('invalid NIGHT_DISCOUNT_PCT');
  }
  let tz = '';
  if (!issues.includes('missing WEBSITE_TIME_ZONE')) {
    tz = String(rawTz).trim();
    try {
      new Intl.DateTimeFormat('en-US', { timeZone: tz });
    } catch (e) {
      issues.push('invalid WEBSITE_TIME_ZONE');
    }
  }
  if (issues.length > 0) throw new ConfigError('invalid app settings: ' + issues.join('; '), issues);
  return { dryFreeMinutes: dry, nightDiscountPct: night, timeZone: tz };
}
