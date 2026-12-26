import { createHash } from 'node:crypto';
import { userDb, requireUser, cors, json } from '../_lib/db.js';
import { decryptSecret } from '../_lib/crypto.js';
import { authorizePlatformAction } from '../_lib/access.js';
import { catalog } from '../providers.js';

const slugify = s => String(s || 'my-api').toLowerCase()
  .replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'my-api';

export default async function handler(req, res) {
  if (cors(req, res)) return;
  const user = await requireUser(req, res);
  if (!user) return;
  if (req.method !== 'POST') return json(res, 405, { error: 'Method not allowed' });

  const prompt = String(req.body?.prompt || '').trim();
  if (prompt.length < 20 || prompt.length > 6000) {
    return json(res, 400, { error: 'Prompt must be 20–6000 characters.' });
  }

  const db = userDb(req);
  const { data: providers, error: providerError } = await db.from('cs_gateway_provider_credentials')
    .select('id,provider').eq('user_id', user.id).is('deleted_at', null)
    .order('created_at', { ascending: false }).limit(5);
  if (providerError) return json(res, 503, { error: 'PROVIDER_VAULT_UNAVAILABLE' });
  if (!providers?.length) {
    return json(res, 424, {
      error: 'MODEL_PROVIDER_REQUIRED',
      message: 'Connect a provider in Providers. Provider free tiers are supported when available from that provider.'
    });
  }

  const system = [
    'Return ONLY valid JSON with keys name,title,description,method,input_schema,output_schema,execution_mode,prompt_template,guardrails,retries.',
    'Generate a production API contract, not source code. Do not emit JavaScript, Python, shell, SQL, or executable code.',
    'execution_mode MUST be llm_workflow. method must be GET or POST. name must be lowercase kebab-case.',
    'input_schema and output_schema must be complete JSON Schema objects with type object, properties, and required arrays when needed.',
    'prompt_template must be a concise instruction for transforming the input into the output_schema.'
  ].join(' ');

  let spec;
  let providerUsed;
  for (const providerRow of providers) {
    try {
      const { data: providerData, error } = await db.rpc('cs_gateway_get_provider_for_test', { p_id: providerRow.id });
      const credential = Array.isArray(providerData) ? providerData[0] : providerData;
      if (error || !credential) continue;
      const secret = decryptSecret(credential.secret_ciphertext);
      const cfg = catalog[providerRow.provider];
      if (!cfg) continue;

      let endpoint;
      let headers;
      let payload;
      if (providerRow.provider === 'google') {
        endpoint = cfg.base_url + '/models/gemini-2.0-flash:generateContent';
        headers = { 'Content-Type': 'application/json', 'x-goog-api-key': secret };
        payload = {
          contents: [{ parts: [{ text: system + '\nUSER REQUEST:\n' + prompt }] }],
          generationConfig: { responseMimeType: 'application/json', temperature: 0.1 }
        };
      } else {
        endpoint = cfg.base_url + '/chat/completions';
        headers = { 'Content-Type': 'application/json', Authorization: 'Bearer ' + secret };
        payload = {
          model: providerRow.provider === 'groq' ? 'llama-3.3-70b-versatile'
            : providerRow.provider === 'openrouter' ? 'openrouter/auto' : 'gpt-4o-mini',
          temperature: 0.1,
          response_format: { type: 'json_object' },
          messages: [{ role: 'system', content: system }, { role: 'user', content: prompt }]
        };
      }

      const response = await fetch(endpoint, {
        method: 'POST', headers, body: JSON.stringify(payload), signal: AbortSignal.timeout(30000)
      });
      if (!response.ok) continue;
      const completion = await response.json();
      const raw = providerRow.provider === 'google'
        ? completion.candidates?.[0]?.content?.parts?.[0]?.text
        : completion.choices?.[0]?.message?.content;
      if (!raw) continue;
      const candidate = JSON.parse(raw);
      if (!/^[a-z0-9-]{2,40}$/.test(candidate.name || '')
        || !['GET', 'POST'].includes(candidate.method)
        || candidate.execution_mode !== 'llm_workflow'
        || candidate.input_schema?.type !== 'object'
        || candidate.output_schema?.type !== 'object'
        || !candidate.input_schema.properties || !candidate.output_schema.properties
        || !candidate.prompt_template) continue;

      spec = candidate;
      providerUsed = providerRow.provider;
      break;
    } catch {
      // Fail over to the next provider without exposing provider errors to the client.
    }
  }

  if (!spec) {
    return json(res, 502, {
      error: 'MODEL_GENERATION_FAILED',
      message: 'No connected provider returned a valid llm_workflow contract. Check credentials and provider quota.'
    });
  }

  const uniqueSuffix = user.id.replace(/-/g, '').slice(-8);
  spec.name = slugify(spec.name) + '-' + uniqueSuffix;
  spec.path = '/u/' + spec.name;
  spec.auth_mode = 'bearer';
  spec.runtime = {
    kind: 'llm_workflow',
    provider: providerUsed,
    timeout_ms: 25000,
    max_body_bytes: 65536,
    retries: Math.min(2, Math.max(0, Number(spec.retries) || 1))
  };
  const digest = createHash('sha256').update(JSON.stringify(spec)).digest('hex');

  const access = await authorizePlatformAction(db, user, 'api.generate');
  if (!access.ok) return json(res, access.status, { error: access.error, message: access.message });

  const { data: api, error: apiError } = await db.from('cs_platform_apis').insert({
    owner_id: user.id,
    slug: spec.name,
    title: String(spec.title || spec.name).slice(0, 100),
    description: String(spec.description || prompt).slice(0, 2000)
  }).select('*').single();
  if (apiError) return json(res, 409, { error: 'API_SAVE_FAILED', message: 'Could not save this API slug.' });

  const { data: version, error: versionError } = await db.from('cs_platform_api_versions').insert({
    api_id: api.id, version: '1.0.0', spec_json: spec, bundle_sha256: digest, status: 'draft'
  }).select('*').single();

  if (versionError) {
    await db.from('cs_platform_apis').delete().eq('id', api.id).eq('owner_id', user.id);
    return json(res, 500, { error: 'VERSION_SAVE_FAILED' });
  }

  return json(res, 201, {
    api, version, spec, spec_hash: digest, provider_used: providerUsed, status: 'draft'
  });
}
