import { userDb, requireUser, cors, json } from '../_lib/db.js';

export default async function handler(req, res) {
  if (cors(req, res)) return;
  const user = await requireUser(req, res);
  if (!user) return;
  if (req.method !== 'POST') return json(res, 405, { error: 'Method not allowed' });

  const apiId = String(req.body?.api_id || '');
  if (!apiId) return json(res, 400, { error: 'api_id required' });
  const db = userDb(req);

  const { data: api, error: apiError } = await db.from('cs_platform_apis')
    .select('id,owner_id').eq('id', apiId).eq('owner_id', user.id).single();
  if (apiError || !api) return json(res, 404, { error: 'API not found' });

  const { data: version, error: versionError } = await db.from('cs_platform_api_versions')
    .select('id,version,spec_json,bundle_sha256').eq('api_id', apiId)
    .order('created_at', { ascending: false }).limit(1).single();
  if (versionError || !version) return json(res, 404, { error: 'No generated version found' });
  if (version.spec_json?.execution_mode !== 'llm_workflow'
    || version.spec_json?.input_schema?.type !== 'object'
    || version.spec_json?.output_schema?.type !== 'object') {
    return json(res, 422, { error: 'API contract validation failed or uses an unavailable runtime' });
  }

  const { data: published, error: publishError } = await db.rpc('cs_platform_publish_api', {
    p_api_id: apiId,
    p_version_id: version.id
  });
  if (publishError || published !== true) {
    const message = publishError?.message || 'Atomic publish failed';
    const paymentRequired = /payment required/i.test(message) || publishError?.code === 'P0001';
    return json(res, paymentRequired ? 402 : 409, {
      error: paymentRequired ? 'PAYMENT_REQUIRED' : 'PUBLISH_FAILED',
      message: paymentRequired ? 'An active non-expired plan or token credits are required.' : message
    });
  }

  return json(res, 200, {
    ok: true,
    api_id: apiId,
    version: version.version,
    endpoint: '/u/' + version.spec_json.name,
    method: version.spec_json.method,
    spec_hash: version.bundle_sha256,
    message: 'Published atomically. Endpoint requires a CrypticAsad live API key.'
  });
}
