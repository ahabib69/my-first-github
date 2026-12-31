import { userDb, userFromRequest, cors, json } from './_lib/db.js';

export default async function handler(req, res) {
  if (cors(req, res)) return;
  const user = await userFromRequest(req);
  if (!user) return json(res, 401, { error: 'Authentication required' });
  const db = userDb(req);
  if (req.method === 'GET') {
    const [{ data: billing, error: billingError }, { data: payments, error: paymentError }, { data: profile }] = await Promise.all([
      db.rpc('cs_gateway_public_billing'),
      db.from('cs_gateway_payment_requests')
        .select('id,plan_id,amount_bdt,payment_method,sender_number,transaction_id,status,created_at')
        .eq('user_id', user.id).order('created_at', { ascending: false }).limit(20),
      db.from('cs_platform_users')
        .select('plan,plan_active,plan_expires_at,token_credits,plan_credits_remaining,free_approved,suspended')
        .eq('id', user.id).maybeSingle()
    ]);
    if (billingError || paymentError) return json(res, 500, { error: 'Could not load billing information' });
    return json(res, 200, { billing, payments: payments || [], profile: profile || null });
  }
  if (req.method === 'POST') {
    const { data, error } = await db.rpc('cs_gateway_submit_payment', {
      p_plan: req.body?.plan_id,
      p_method: req.body?.payment_method,
      p_sender: req.body?.sender_number,
      p_transaction: req.body?.transaction_id
    });
    if (error) return json(res, 400, { error: error.message });
    return json(res, 201, data);
  }
  return json(res, 405, { error: 'Method not allowed' });
}
