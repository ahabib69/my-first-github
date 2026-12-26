import { cors, json, publicDb } from './_lib/db.js';

export default async function handler(req, res) {
  if (cors(req, res)) return;
  if (req.method !== 'GET') return json(res, 405, { error: 'Method not allowed' });

  const missing = [];
  if (!process.env.SUPABASE_URL) missing.push('SUPABASE_URL');
  if (!process.env.SUPABASE_ANON_KEY) missing.push('SUPABASE_ANON_KEY');
  if (!/^[a-f0-9]{64}$/i.test(process.env.MASTER_ENCRYPTION_KEY || '')) {
    missing.push('MASTER_ENCRYPTION_KEY (32-byte hex)');
  }
  if (missing.length) return json(res, 503, {
    ok: false, error: 'SERVER_CONFIGURATION_INVALID', missing
  });

  try {
    const db = publicDb();
    const { data, error } = await db.rpc('cs_gateway_health');
    if (error || data !== true) throw new Error('Database health check failed');
    return json(res, 200, {
      ok: true,
      service: 'cryptic-asad-gateway',
      database: 'connected',
      runtime: {
        llm_workflow: 'enabled',
        code_handler: 'disabled_until_isolation_is_provisioned'
      },
      timestamp: new Date().toISOString()
    });
  } catch {
    return json(res, 503, { ok: false, error: 'DATABASE_UNAVAILABLE' });
  }
}
