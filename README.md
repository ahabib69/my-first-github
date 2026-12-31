# CrypticAsad Gateway

Secure API gateway dashboard and Vercel serverless API.

## Stack
- React + Vite dashboard
- Supabase Auth for registration, password hashing, email confirmation and sessions
- Supabase Postgres for persistent API keys, encrypted provider credentials and request logs
- Vercel Node.js functions for authenticated management APIs and upstream provider proxying

## Local development
```bash
npm install
npm run dev
npm test
npm run build
```

## Required Supabase migration
Apply `supabase/migrations/202612260001_gateway.sql` to a dedicated Supabase project before enabling production access. The migration creates profile, API-key, provider-vault and request-log tables, adds indexes, enables RLS, grants only required columns, and exposes narrowly scoped security-definer RPCs for gateway key resolution, usage recording, health and owner-scoped provider tests.

## Required Vercel environment variables
Set the following for Production, Preview and Development as appropriate:
- `VITE_SUPABASE_URL`: Supabase project URL (public frontend configuration)
- `VITE_SUPABASE_ANON_KEY`: Supabase publishable/anon key (public frontend configuration)
- `SUPABASE_URL`: same project URL (server-side)
- `SUPABASE_ANON_KEY`: publishable/anon key (server-side user JWT validation)
- `MASTER_ENCRYPTION_KEY`: 32 random bytes encoded as 64 hex characters; server only, keep stable and back it up securely
- `ALLOWED_ORIGIN`: exact deployed frontend origin, e.g. `https://cryptic-asad-gateway.vercel.app`

Redeploy after setting environment variables. Do not commit secrets to Git.

## API
- `GET /api/health`
- `GET /v1/models` (OpenAI-compatible model discovery; requires a gateway API key)
- `POST /v1/chat/completions` (OpenAI-compatible chat completions; use `qwen/qwen3-235b-a22b` for the configured OpenRouter Qwen route; set `stream:false`)

- `GET|POST|DELETE /api/keys` (Supabase user session)
- `GET|POST|PATCH|DELETE /api/providers` (Supabase user session)
- `POST /api/providers/test` (tests the saved credential against the real provider)
- `GET /api/usage` (Supabase user session)
- `POST /api/gateway/openrouter`
- `POST /api/gateway/groq`
- `POST /api/gateway/google`
- `POST /api/gateway/openai`

Gateway requests use `Authorization: Bearer sk_cryptic_...`. The key is SHA-256 hashed before persistence; provider credentials use AES-256-GCM encryption. Gateway calls are forwarded to the selected provider and upstream responses/status codes are returned. Request metadata is recorded without storing prompt bodies or secrets. Per-user rate limiting is 60 requests per minute based on persisted request logs.

## Operational and billing notes
Supabase Auth performs password hashing and session issuance. Vercel runs the API functions. Provider inference is not free: users supply their own provider credentials and pay the provider directly. Platform owner fee policy does not waive Supabase/Vercel/provider usage charges. Keep the encryption key backed up; losing it makes saved provider credentials unrecoverable.

## Scope and limitations
- This MVP supports OpenAI-compatible chat-completions requests for OpenRouter, Groq and OpenAI, plus text generation via Google Gemini `generateContent`.
- Streaming responses, per-key scopes, billing/subscriptions, provider credential rotation history, organization/team workspaces and admin moderation are not included.
- Provider credentials are stored encrypted at rest in Postgres, but Supabase database-level encryption and backups remain the underlying storage provider's responsibility.


## Production backend

The gateway stores its isolated data in `cs_gateway_*` tables inside the configured Supabase project. It does not modify the host application's existing tables. Configure `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`, `MASTER_ENCRYPTION_KEY` (64 hex characters), and `ALLOWED_ORIGIN` in Vercel. Provider inference supports BYOK and owner-managed shared provider credentials for approved users. The caller's own provider key takes priority; otherwise the gateway can use the owner's shared key. Platform request credits are deducted per inference call; the upstream provider bills the account whose key is used. Free access is admin-approved only.
