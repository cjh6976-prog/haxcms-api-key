# Hosted user-owned API keys

The default static build is a public review using sample credentials, independent
of this backend. It is suitable for sending to the professor before integration.
To build the authenticated frontend instead, set `HAX_PUBLIC_REVIEW=false` in
Vercel, complete the configuration below, and redeploy. Keep the backend's
authentication requirements in place even when the review frontend is public.

Each permitted HAX account owns its own provider settings. The backend verifies
the HAX session on protected requests. Users submit keys through the password
fields; settings responses return configured-secret markers, never saved keys.
Postgres stores authenticated AES-256-GCM envelopes bound to account/session IDs.
An environment variable holds the encryption master key, not users' API keys.

## Required services

1. A public HTTPS HAX installation supporting the existing session API adapter.
   Confirm its routes with the professor before deployment. This project does
   not create accounts or provide an independent identity provider.
2. A dedicated hosted Postgres database, for example through Vercel Marketplace.
   Select its region near the function region. Confirm the provider plan before
   provisioning; no database is provisioned automatically by this repository.
3. The Vercel project `haxcms-api-key`.

## Server environment variables

Configure these in Vercel project Settings → Environment Variables. Keep preview
and production databases, users, and encryption keys separate.

| Variable | Value |
| --- | --- |
| `HAX_PROVIDER_DATABASE_URL` | TLS connection string from the database integration. Neon's prefixed `HAX_PROVIDER_DATABASE_DATABASE_URL` and `HAX_PROVIDER_DATABASE_POSTGRES_URL`, or unprefixed `DATABASE_URL` / `POSTGRES_URL`, also work. |
| `HAX_PROVIDER_KEY` | A randomly generated, base64-encoded 32-byte encryption master key. Store a protected recovery copy. |
| `HAX_PROVIDER_URL` | Public HTTPS URL of the real HAX installation. |
| `HAX_PROVIDER_ADMINS` | Comma-separated usernames allowed to manage their own keys. This is an explicit allowlist, not automatic access for all site visitors. |

Do not give these variables client-exposed prefixes or embed them in HTML.
Use the hosting platform's secret variable controls. Never paste their values
into GitHub, chat, screenshots, or commands that print them. Losing the master
key makes existing encrypted records unrecoverable. Replacing the environment
variable alone is not a key rotation or a data migration.

## Initialize and deploy

Supply the server variables privately in a local environment, then run:

```powershell
npm run setup:hosted-storage
npm test
npm run build
```

The setup command creates only the dedicated `hax_provider_*` tables and checks
the encryption key fingerprint. Use a database owned by this app. Setup does
not import local demo credentials or create a shared API key.

Vercel deploys `api/providers.js` as the Node function. `/mock-api` rewrites to
that function so the existing frontend client and editor use the same origin.
The static frontend build includes no storage or authentication modules.
Without required hosted configuration the function returns 503 and accepts no
keys. Local `npm start` continues using the private SQLite adapter.

## Validation still needed on the real host

The automated hosted tests run the SQL against an embedded PostgreSQL engine.
They cover encryption, ciphertext substitution/tampering, separate account
ownership, restart/sign-in persistence, logout, stale/expired proofs and secret
redaction. They do not replace testing real database TLS/pooling, serverless
concurrency, or the professor's authentication service.

Before accepting real users, verify two different HAX accounts on the deployment,
save and use their separate sample credentials, then check logout and expiry.
Review access controls, dependency vulnerabilities, rate limits, logging,
backups, recovery, and deletion requirements with the deployment owner. Database
roles should have access only to this application's data. A trusted reverse
proxy must overwrite forwarded headers. The demo password never authorizes
account-mode saves.
