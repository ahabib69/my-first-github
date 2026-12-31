import { userDb, userFromRequest, cors, json } from './_lib/db.js';

const OWNER_EMAIL = 'mdasadhabib69@gmail.com';

export default async function handler(req, res) {
  if (cors(req, res)) return;
  const user = await userFromRequest(req);
  if (!user) return json(res, 401, { error: 'Authentication required' });
  if (String(user.email || '').toLowerCase() !== OWNER_EMAIL) {
    return json(res, 403, { error: 'Owner access required' });
  }
  const db = userDb(req);
  if (req.method === 'GET') {
    const { data, error } = await db.rpc('cs_gateway_admin_dashboard');
    if (error) return json(res, 500, { error: 'Could not load admin dashboard' });
    return json(res, 200, data);
  }
  if (req.method !== 'POST') return json(res, 405, { error: 'Method not allowed' });
  const body = req.body || {};
  let result;
  if (body.action === 'update_user') {
    const { data, error } = await db.rpc('cs_gateway_admin_update_user', {
      p_user_id: body.user_id,
      p_action: body.user_action,
      p_plan: body.plan || 'free',
      p_credits: Number.isFinite(Number(body.credits)) ? Math.max(0, Math.min(1000000, Number(body.credits))) : 100,
      p_days: Number.isFinite(Number(body.days)) ? Math.max(1, Math.min(365, Number(body.days))) : 30
    });
    if (error) return json(res, 400, { error: error.message });
    result = data;
  } else if (body.action === 'review_payment') {
    const { data, error } = await db.rpc('cs_gateway_admin_review_payment', {
      p_payment_id: body.payment_id,
      p_decision: body.decision
    });
    if (error) return json(res, 400, { error: error.message });
    result = data;
  } else if (body.action === 'update_settings') {
    const { data, error } = await db.rpc('cs_gateway_admin_update_payment_settings', {
      p_bkash: String(body.bkash || '').trim(),
      p_nagad: String(body.nagad || '').trim()
    });
    if (error) return json(res, 400, { error: error.message });
    result = data;
  } else {
    return json(res, 400, { error: 'Unknown admin action' });
  }
  return json(res, 200, { ok: true, result });
}
