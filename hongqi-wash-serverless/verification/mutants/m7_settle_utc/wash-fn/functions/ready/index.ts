import type { FnContext, HttpRequest, HttpResponse } from '../../../wash-core/types.ts';
import { loadConfig } from '../../../wash-core/config.ts';

export default async function ready(context: FnContext, req: HttpRequest): Promise<HttpResponse> {
  try {
    const cfg = loadConfig(context.settings);
    return { status: 200, jsonBody: { ready: true, settings: cfg } };
  } catch (e: any) {
    if (e && e.name === 'ConfigError') {
      return { status: 503, jsonBody: { ready: false, error: 'CONFIG_INVALID', issues: e.issues } };
    }
    throw e;
  }
}
