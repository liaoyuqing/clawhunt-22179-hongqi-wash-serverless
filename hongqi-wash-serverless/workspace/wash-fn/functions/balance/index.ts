import type { FnContext, HttpRequest, HttpResponse } from '../../../wash-core/types.ts';

export default async function balance(context: FnContext, req: HttpRequest): Promise<HttpResponse> {
  const memberId = req.params && req.params.memberId ? String(req.params.memberId) : '';
  const member = await context.storage.getEntity('members', memberId, 'meta');
  if (!member) return { status: 404, jsonBody: { error: 'MEMBER_NOT_FOUND' } };
  return { status: 200, jsonBody: { memberId: member.memberId, balanceUses: Number(member.balanceUses || 0) } };
}
