# CrypticAsad Gateway

A dark, responsive API gateway owner-console starter for API key management, provider BYOK, products, usage and documentation.

## Run locally

```bash
npm install
npm run dev
```

## Current implementation status

- Responsive React/Vite dashboard and navigation: implemented.
- Browser-only demo key generation: implemented using Web Crypto SHA-256. The raw key exists only in browser memory for this demo.
- Persistent key storage, authenticated server-side key verification, provider secret vault, live upstream proxying, rate limits, billing, and request analytics: **not yet implemented**.
- Do not use generated demo keys for production. Do not enter provider secrets in this frontend.

## Production architecture next

Add a persistent database (e.g. Supabase/Postgres), server-side hashed key storage, owner authentication/authorization, encrypted provider credentials, rate limiting, audit logs, and a backend gateway proxy. Deploy the frontend to Vercel and the API service to a suitable server runtime. Provider API usage may incur charges; owner access can be fee-free at the platform layer but cannot eliminate upstream provider costs.
