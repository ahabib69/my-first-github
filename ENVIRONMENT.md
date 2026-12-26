# CrypticAsad Gateway — server configuration

Required Vercel server environment variables (Production, Preview and Development):

- `SUPABASE_URL`: Supabase project URL used by server API routes.
- `SUPABASE_ANON_KEY`: Supabase anon/publishable key. Authenticated routes forward the caller's verified Supabase session JWT and rely on RLS.
- `MASTER_ENCRYPTION_KEY`: 32-byte random key encoded as exactly 64 hexadecimal characters. Used only by server routes to encrypt/decrypt provider credentials with AES-256-GCM.

Frontend variables:

- `VITE_SUPABASE_URL`: same Supabase project URL, exposed to the browser.
- `VITE_SUPABASE_ANON_KEY`: Supabase anon/publishable key, exposed to the browser.

Optional:

- `ALLOWED_ORIGIN`: comma-separated explicit browser origins. Same-origin requests are also allowed by the API CORS helper.

Do not set service-role credentials in the browser. Do not commit real environment values. API routes validate required configuration when invoked; no environment-dependent validation runs during Vite static build.

Runtime boundaries:
- `llm_workflow` runs only through connected provider credentials decrypted server-side.
- `code_handler` and `hybrid` remain disabled until a real V8 isolate/microVM sandbox is provisioned.
- API keys are generated as `sk_live_<48 hex>`; only SHA-256 hashes and display prefixes are persisted.
