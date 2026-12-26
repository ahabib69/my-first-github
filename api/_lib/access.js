import { randomUUID } from 'node:crypto';

export async function authorizePlatformAction(db, user, action) {
  const { data, error } = await db.rpc('cs_platform_authorize_action', {
    p_user_id: user.id,
    p_request_id: randomUUID(),
    p_action: action
  });
  const result = Array.isArray(data) ? data[0] : data;
  if (error || !result) {
    return {
      ok: false,
      status: 503,
      error: 'ACCESS_CHECK_UNAVAILABLE',
      message: 'The platform access check is unavailable. No action was performed.'
    };
  }
  if (result.allowed !== true) {
    return {
      ok: false,
      status: result.reason === 'payment_required' ? 402 : 403,
      error: result.reason === 'payment_required' ? 'PAYMENT_REQUIRED' : 'ACCESS_DENIED',
      message: result.reason === 'payment_required'
        ? 'An active non-expired Basic/Pro plan or token credits are required.'
        : 'This account is not authorized to perform this action.'
    };
  }
  return { ok: true, billingSource: result.billing_source };
}
