# HAX API Key Settings

The public Vercel link accepts your own YouTube API key in browser-tab storage
and sends live search requests directly to Google. It checks new keys before
opening save confirmation. Provider keys are not sent to the passkey service.

Save confirmation offers passkeys above the existing `demo-password` fallback.
Expand **Create an account, sign in, or manage passkeys** to create a standalone
account, enroll a device passkey, sign in, rename or remove passkeys. Then choose
**Confirm with a passkey & save** for fresh verification of the pending changes.
These accounts are separate from HAX accounts; settings still belong to the
browser tab. A passkey is scoped to this site's domain, so enroll one here even
if you already have one on the original passkey demo.

The server stores passkey accounts, public keys, counters, expiring challenges
and session digests in the existing Postgres connection. A transaction and row
lock make challenge consumption, counter changes and session rotation atomic.
WebAuthn checks the signature, origin, relying party, user verification and
the exact settings digest. The API key is never included in passkey requests.

The integration adapts [Brandon Park's HAXCMS passkey demo](https://github.com/bpark5/haxcms-passkey-demo).
Source revision, license, and modifications are documented in
`vendor/passkey-demo/UPSTREAM.md`. Optional email recovery uses the upstream
`RESEND_API_KEY`, `PASSKEY_RECOVERY_FROM`, and `PASSKEY_RECOVERY_SECRET` settings;
its controls stay hidden until email is configured. `PASSKEY_ORIGIN` can specify
the canonical domain; it defaults to `https://haxcms-api-key.vercel.app`.

Validation: `npm test`, `npm run test:passkeys`, and
`npm run build && npm run test:passkey-browser` (Chrome virtual authenticator).
Use values beginning with `sample-` and `demo-password` to confirm review saves.
Local development and the full authenticated backend remain available for real
integration. Set the build variable `HAX_PUBLIC_REVIEW=false` only when the
hosted authentication and storage have been configured and verified.

Hosted per-account encrypted storage and Vercel setup are documented in
[Vercel hosting](docs/vercel-hosting.md). Hosting requires a Postgres database,
a server-only encryption key, and a real HAX authentication service. No user's
API key is bundled with the app or configured as a shared Vercel variable.

A standalone Lit and HAX DDD provider-settings component for [HAX issue #2837](https://github.com/haxtheweb/issues/issues/2837), with a local development server for testing.

## Integrating into HAX

Start with the [integration handoff](docs/integration.md). Import
`hax-api-key-settings.js` and supply its `api` property using the configurable
`createProviderClient` factory or the host's existing API adapter. The component
requires an explicit client. The local page supplies `localProviderClient` through
`lib/local-settings.js` and enables the standalone editor link explicitly.

The handoff defines required callbacks, endpoint mapping, host events, storage
ownership, and remaining CMS integration work. Backend endpoint paths in its
example are proposed integration targets.

## Local development

```sh
npm install
npm run setup:storage
npm start
```

Use Node.js 24 or later. Open the URL printed by the development server.

The one-time setup creates an encryption key in `../.hax-api-key-keys/master.key`
and prepares `../.hax-api-key-data`. Saved settings and encrypted credentials live
in `../.hax-api-key-data/providers.sqlite`, outside this web server root. The key
file is separate from the database. Keep the original key to reopen the data.
Setup preserves an existing key and refuses to replace a missing key when a
database already exists.

For another private location, set `HAX_PROVIDER_DATA_DIR` and
`HAX_PROVIDER_KEY_FILE` before setup and startup. Alternatively supply a
base64-encoded 32-byte key as `HAX_PROVIDER_KEY`. All storage and key-file paths
must remain outside this project's web root. The server never returns key material
or secret references to the browser.

The local adapter uses Node's built-in SQLite module, which prints an experimental
feature warning on Node 24. HAX account authentication is available through the configured server adapter.
Production hosting remains integration work. Use sample credentials in the demo.

### Vercel development

Run `vercel dev` from this folder. On the first run, follow the CLI prompts to
link the folder to your Vercel project. Open the localhost URL printed by Vercel.
The Vercel configuration starts the same development server using Vercel's
assigned internal port. The public local port defaults to 3000, or use
`vercel dev --listen 3001` to choose another port.

## Prototype workflow

To sign in with an existing HAX account, follow the
[HAX authentication setup](docs/hax-authentication.md). It explains the separate
HAX installation address, server-side administrator list, and account ownership.
Without `HAX_PROVIDER_URL`, this project runs in its existing demo mode.

Select a built-in provider, enable it, and enter sample credentials. Provider
definitions drive the form fields. Anthropic and custom connections also expose
an endpoint and optional model. Add provider creates a custom connection that
can be removed. Built-in definitions are fixed.

Save changes validates all enabled providers and saves the entire draft in
a private SQLite database through HTTP endpoints. Confirm saves with the sample password
`demo-password`. Discard restores the last saved settings, including provider
additions and removals. Reloading loads the server snapshot for the current cookie.
Saved sessions survive server restarts with the same browser cookie and encryption
key. Anonymous demo sessions and their saved credentials expire after 30 minutes of inactivity. Use
sample credentials.

Security: password dots only mask the screen. Stored credentials use AES-256-GCM
encryption and are omitted from settings responses. Local demo mode is restricted
to localhost. Public hosting requires HAX account authentication and HTTPS; any
reverse proxy must overwrite forwarded headers from untrusted clients. Do not
publish a real credential using the public demo password. The production host
must protect the database, encryption key, backups, and request logs. Deployment
and dependency security still require review before accepting public users' keys.

This prototype implements local encrypted persistence and demonstrates the UI and
data flow. The configurable HAX adapter verifies account authentication. The
standalone YouTube search broker is implemented. A valid-key live search check,
OAuth authorization, and full HAXcms backend integration remain pending.

## Schema and API proposal

Read [the API contract and data flow](docs/api-contract.md) for the proposed
server requests, secret handling, protected saves, storage, and remaining work.
The [OpenAPI document](docs/openapi.json) describes the working mock HTTP API.
The [storage design](docs/storage-design.md) and
[storage schema](schema/provider-storage.schema.json) define the proposed
persisted format. [Examples](examples) cover multiple credentials, AI settings,
and OAuth configuration. The local adapter stores configuration, encrypted
credentials, revision updates, and confirmation-proof consumption in one SQLite
transaction. Credential encryption uses AES-256-GCM with a fresh nonce and binding
to the session, provider, credential field, and secret reference.
The [provider definition schema](schema/provider-definition.schema.json) describes
the form metadata. Custom providers can use API-key or OAuth 2.0 configuration.
The API-key template supports two credentials. Saved credentials are represented
as configured fields and can be replaced or explicitly cleared.

Run `npm test` to check HTTP loading and saving, proof expiry and replay prevention,
session isolation, secret handling, revision conflicts, validation, and custom
provider deletion, disk encryption, restart recovery, atomic rollback, and
concurrent server processes. Inspect `/mock-api?route=providers` and
`/mock-api?route=authorize` in the browser Network tab to follow the save flow.
Restart the server after changing its configuration or middleware.


## Test YouTube in HAX

After changing dependencies or development-server configuration, restart
`vercel dev --listen 3004` (or `npm start`). Save the YouTube settings, then open
**Test saved providers in HAX** in the settings header. This opens `editor.html`
with the actual standalone HAX editor and the current session's App Store.
Enable YouTube and save a key to make its media search available. Disable it and
reload the editor to remove it while retaining the credential. The search broker
also checks the saved enabled flag on every request, so stale editor definitions
cannot keep searching after disable.

Use HAX's media/source search to select YouTube, enter a query, and insert a video
result. A valid YouTube Data API key with API access and available quota is needed
for live results. Sample keys support configuration and visibility tests. Browser
checks use fixture results to verify search mapping and actual HAX video insertion.
Editor content on this page is temporary.

The `/mock-api?route=app-store` endpoint emits HAX's App Store format.
`/mock-api?route=youtube-search&q=...` brokers searches to Google's fixed endpoint
using the encrypted stored credential. Keys are omitted from browser App Store
JSON and search requests. This first adapter covers YouTube. Vimeo, GIPHY,
Unsplash, Flickr, AI services, and custom providers remain settings-only.

The integration runs in this separate repository's standalone HAX editor. Wiring
the adapter into HAXcms's existing `generateAppStore` and provider-search backend
requires a separate CMS integration. This repository does not change the CMS's
existing configuration files or endpoints.
