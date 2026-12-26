import { publicDb, cors, json } from '../_lib/db.js';
import { hashKey, decryptSecret } from '../_lib/crypto.js';
import { catalog } from '../providers.js';
import { catchAllSegments } from '../_lib/routes.js';

export const config = { api: { bodyParser: { sizeLimit: '1mb' } } };

export default async function handler(req, res) {
  if (cors(req, res)) return;
  if (req.method !== 'POST') return json(res, 405, { error: 'Only POST is supported' });
  const started = Date.now();
  const token = (req.headers.authorization || '').replace(/^Bearer\s+/i, '');
  if (!token) return json(res, 401, { error: 'Gateway API key required' });
  const provider = String(catchAllSegments(req, 'gateway')[0] || req.headers['x-cryptic-provider'] || '');
  const cfg = catalog[provider];
  if (!cfg) return json(res, 400, { error: 'Unknown provider. Use openrouter, groq, google or openai.' });

  const db = publicDb();
  const { data: resolved, error: resolveError } = await db.rpc('cs_gateway_resolve_key', {
    p_hash: hashKey(token), p_provider: provider
  });
  const key = Array.isArray(resolved) ? resolved[0] : resolved;
  if (resolveError || !key) return json(res, 401, { error: 'Invalid API key or provider not configured' });
  if (!key.is_owner && Number(key.recent_count) >= 60) {
    return json(res, 429, { error: 'Rate limit exceeded. Maximum 60 requests per minute.' });
  }

  let secret;
  try { secret = decryptSecret(key.secret_ciphertext); }
  catch { return json(res, 503, { error: 'Provider vault cannot decrypt credentials' }); }

  const body = req.body && typeof req.body === 'object' ? req.body : {};
  const endpoint = provider === 'google'
    ? 'models/' + encodeURIComponent(String(body.model || 'gemini-2.0-flash')) + ':generateContent'
    : 'chat/completions';
  const target = cfg.base_url + '/' + endpoint;
  const headers = { 'Content-Type': 'application/json' };
  headers[cfg.auth_header] = cfg.auth_prefix + secret;
  const payload = provider === 'google'
    ? { contents: [{ parts: [{ text: String(body.prompt || body.messages?.map(m => m.content).join('\n') || '') }] }] }
    : body;

  try {
    let upstream;
    for (let attempt = 0; attempt < 2; attempt++) {
      upstream = await fetch(target, {
        method: 'POST', headers, body: JSON.stringify(payload), signal: AbortSignal.timeout(45000)
      });
      if (![502, 503, 504].includes(upstream.status) || attempt === 1) break;
      await new Promise(resolve => setTimeout(resolve, 350));
    }
    const status = upstream.status;
    const responseText = await upstream.text();
    let result;
    try { result = JSON.parse(responseText); }
    catch { result = { raw: responseText.slice(0, 20000) }; }

    await db.rpc('cs_gateway_record_request', {
      p_key_id: key.key_id, p_user_id: key.user_id, p_provider: provider,
      p_endpoint: endpoint, p_status: status, p_latency: Date.now() - started,
      p_error: status >= 400 ? 'UPSTREAM_ERROR' : null
    });
    return res.status(status).json(result);
  } catch (error) {
    const errorCode = error.name === 'TimeoutError' ? 'UPSTREAM_TIMEOUT' : 'UPSTREAM_UNAVAILABLE';
    await db.rpc('cs_gateway_record_request', {
      p_key_id: key.key_id, p_user_id: key.user_id, p_provider: provider,
      p_endpoint: endpoint, p_status: 502, p_latency: Date.now() - started, p_error: errorCode
    });
    return json(res, 502, { error: 'Provider request failed', code: errorCode });
  }
}
