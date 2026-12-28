import type { FnContext } from '../../../wash-core/types.ts';
import { loadConfig } from '../../../wash-core/config.ts';
import { runNightlySettle } from '../../../wash-core/settle.ts';

export default async function nightlySettle(context: FnContext, timer: any): Promise<{ status: number }> {
  const cfg = loadConfig(context.settings);
  const result = await runNightlySettle(context.storage, cfg, context.now);
  context.log.info('nightlySettle target=' + result.targetDate + ' stores=' + result.stores + ' cycles=' + result.processedCycles);
  return { status: 200 };
}
