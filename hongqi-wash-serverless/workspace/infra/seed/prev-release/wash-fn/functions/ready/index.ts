import type { FnContext, HttpRequest, HttpResponse } from '../../../wash-core/types.ts';
import { loadConfig } from '../../../wash-core/config.ts';

export default async function ready(context: FnContext, req: HttpRequest): Promise<HttpResponse> {
  const cfg = loadConfig(context.settings);
  return { status: 200, jsonBody: { ready: true, settings: cfg } };
}
