import { publicDb, cors, json } from '../_lib/db.js';
import { hashKey, decryptSecret } from '../_lib/crypto.js';
import { catalog } from '../providers.js';
import { catchAllSegments } from '../_lib/routes.js';

export const config = { api: { bodyParser: { sizeLimit: '1mb' } } };

const modelCatalog = {
  openrouter: [
    { id: 'qwen/qwen3-235b-a22b', object: 'model', created: 1798300000, owned_by: 'openrouter' }
  ],
  groq: [],
  openai: [],
  google: []
};

function bearer(req) {
  const value = String(req.headers.authorization || '');
  return value.match(/^Bearer\\s+(.+)$/i)?.[1]?.trim() || '';
}

async function resolveKey(db, token, provider) {
  const { data, error } = await db.rpc('cs_gateway_resolve_key', {
    p_hash: hashKey(token), p_provider: provider
  });
  const key = Array.isArray(data) ? data[0] : data;
  if (error || !key) return null;
  return key;
}

async function record(db, key, provider, endpoint, status, started, errorCode = null) {
  try {
    await db.rpc('cs_gateway_record_request', {
      p_key_id: key.key_id, p_user_id: key.user_id, p_provider: provider,
      p_endpoint: endpoint, p_status: status, p_latency: Date.now() - started, p_error: errorCode
    });
  } catch {
    // Logging failure must not break a successful inference response.
  }
}

function providerForModel(model) {
  const value = String(model || '').trim();
  if (value.startsWith('groq:')) return { provider: 'groq', model: value.slice(5) };
  if (value.startsWith('openai:')) return { provider: 'openai', model: value.slice(7) };
  if (value.startsWith('google:')) return { provider: 'google', model: value.slice(7) };
  return { provider: 'openrouter', model: value };
}

function toOpenAIResponse(model, result) {
  const text = result?.candidates?.[0]?.content?.parts?.map(part => part.text || '').join('') || '';
  return {
    id: 'chatcmpl-' + Date.now(), object: 'chat.completion',
    created: Math.floor(Date.now() / 1000), model,
    choices: [{ index: 0, message: { role: 'assistant', content: text }, finish_reason: 'stop' }],
    usage: {
      prompt_tokens: result?.usageMetadata?.promptTokenCount || 0,
      completion_tokens: result?.usageMetadata?.candidatesTokenCount || 0,
      total_tokens: result?.usageMetadata?.totalTokenCount || 0
    }
  };
}

export default async function handler(req, res) {
  if (cors(req, res)) return;
  const route = catchAllSegments(req, 'v1').join('/');
  const token = bearer(req);
  if (!token) return json(res, 401, { error: { message: 'Gateway API key required', type: 'authentication_error' } });

  let db;
  try { db = publicDb(); }
  catch { return json(res, 503, { error: { message: 'Gateway database is not configured', type: 'server_error' } }); }

  if (req.method === 'GET' && route === 'models') {
    const models = [];
    let authorized = false;
    for (const provider of Object.keys(catalog)) {
      const key = await resolveKey(db, token, provider);
      if (!key) continue;
      authorized = true;
      models.push(...(modelCatalog[provider] || []));
    }
    if (!authorized) return json(res, 401, { error: { message: 'Invalid API key or no provider configured', type: 'authentication_error' } });
    return json(res, 200, { object: 'list', data: models });
  }

  if (req.method !== 'POST' || route !== 'chat/completions') {
    return json(res, 404, { error: { message: 'Unknown OpenAI-compatible route', type: 'invalid_request_error' } });
  }

  const body = req.body && typeof req.body === 'object' ? req.body : {};
  const requestedModel = String(body.model || '').trim();
  if (!requestedModel) return json(res, 400, { error: { message: 'model is required', type: 'invalid_request_error' } });
  if (body.stream === true) return json(res, 400, { error: { message: 'Streaming is not supported yet; set stream:false', type: 'invalid_request_error' } });

  const selected = providerForModel(requestedModel);
  const provider = selected.provider;
  const model = selected.model;
  const cfg = catalog[provider];
  if (!cfg) return json(res, 400, { error: { message: 'Unsupported provider', type: 'invalid_request_error' } });

  const started = Date.now();
  const key = await resolveKey(db, token, provider);
  if (!key) return json(res, 401, { error: { message: 'Invalid API key or no ' + provider + ' provider configured', type: 'authentication_error' } });
  if (!key.is_owner && Number(key.recent_count) >= 60) {
    return json(res, 429, { error: { message: 'Rate limit exceeded (60 requests/minute)', type: 'rate_limit_error' } });
  }

  let secret;
  try { secret = decryptSecret(key.secret_ciphertext); }
  catch { return json(res, 503, { error: { message: 'Provider credential could not be decrypted', type: 'server_error' } }); }

  let target;
  const headers = { 'Content-Type': 'application/json' };
  let payload;
  if (provider === 'google') {
    target = cfg.base_url + '/models/' + encodeURIComponent(model) + ':generateContent';
    headers[cfg.auth_header] = cfg.auth_prefix + secret;
    const prompt = (Array.isArray(body.messages) ? body.messages : [])
      .map(message => String(message.role || 'user') + ': ' + (typeof message.content === 'string' ? message.content : JSON.stringify(message.content)))
      .join('\\n');
    payload = { contents: [{ parts: [{ text: prompt }] }] };
  } else {
    target = cfg.base_url + '/chat/completions';
    headers[cfg.auth_header] = cfg.auth_prefix + secret;
    payload = { ...body, model };
  }

  try {
    const upstream = await fetch(target, {
      method: 'POST', headers, body: JSON.stringify(payload), signal: AbortSignal.timeout(45000)
    });
    const status = upstream.status;
    const raw = await upstream.text();
    let result;
    try { result = JSON.parse(raw); }
    catch { result = { error: { message: raw.slice(0, 4000) || 'Invalid upstream response' } }; }
    if (provider === 'google' && status < 400) result = toOpenAIResponse(requestedModel, result);
    await record(db, key, provider, 'v1/chat/completions', status, started, status >= 400 ? 'UPSTREAM_ERROR' : null);
    return res.status(status).json(result);
  } catch (error) {
    const code = error.name === 'TimeoutError' ? 'UPSTREAM_TIMEOUT' : 'UPSTREAM_UNAVAILABLE';
    await record(db, key, provider, 'v1/chat/completions', 502, started, code);
    return json(res, 502, { error: { message: 'Provider request failed', type: 'upstream_error', code } });
  }
}
