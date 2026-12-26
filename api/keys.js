import { userDb, requireUser, cors, json } from './_lib/db.js';
import { newApiKey } from './_lib/crypto.js';
import { authorizePlatformAction } from './_lib/access.js';

export default async function handler(req, res) {
  if (cors(req, res)) return;
  const user = await requireUser(req, res);
  if (!user) return;
  const db = userDb(req);

  if (req.method === 'GET') {
    const { data, error } = await db.from('cs_gateway_api_keys')
      .select('id,name,prefix,created_at,last_used_at,revoked_at')
      .eq('user_id', user.id).is('revoked_at', null).order('created_at', { ascending: false });
    if (error) return json(res, 500, { error: 'Could not load API keys' });
    return json(res, 200, { keys: data });
  }

  if (req.method === 'POST') {
    const name = String(req.body?.name || 'My API key').trim().slice(0, 64);
    if (!name) return json(res, 400, { error: 'A key name is required' });
    const access = await authorizePlatformAction(db, user, 'api_key.create');
    if (!access.ok) return json(res, access.status, { error: access.error, message: access.message });
    const key = newApiKey();
    const { data, error } = await db.from('cs_gateway_api_keys')
      .insert({ user_id: user.id, name, prefix: key.prefix, key_hash: key.hash })
      .select('id,name,prefix,created_at').single();
    if (error) return json(res, 500, { error: 'Could not create API key' });
    return json(res, 201, {
      key: data,
      secret: key.secret,
      warning: 'Copy this secret now. It is stored only as a SHA-256 hash and cannot be retrieved again.'
    });
  }

  if (req.method === 'DELETE') {
    const id = String(req.query.id || '');
    if (!id) return json(res, 400, { error: 'Key id required' });
    const { error } = await db.from('cs_gateway_api_keys')
      .update({ revoked_at: new Date().toISOString() }).eq('id', id).eq('user_id', user.id);
    if (error) return json(res, 500, { error: 'Could not revoke API key' });
    return json(res, 200, { ok: true });
  }

  return json(res, 405, { error: 'Method not allowed' });
}
