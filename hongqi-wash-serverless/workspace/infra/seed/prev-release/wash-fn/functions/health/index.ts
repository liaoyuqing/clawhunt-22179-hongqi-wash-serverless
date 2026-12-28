import type { FnContext, HttpRequest, HttpResponse } from '../../../wash-core/types.ts';

export default async function health(context: FnContext, req: HttpRequest): Promise<HttpResponse> {
  return { status: 200, jsonBody: { ok: true, service: 'mumian-wash' } };
}
