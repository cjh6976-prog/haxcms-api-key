# Provider API proposal

The [OpenAPI document](openapi.json) describes the current mock endpoints.
The [storage design](storage-design.md) explains the proposed stored JSON,
secret references, update transactions, deletion, and migration.

This is a version 1 proposal for issue #2837 with a working local HTTP demo.
The development server exposes the following endpoints through both `npm start`
and `vercel dev`.

| Operation | Request |
| --- | --- |
| Load | `GET /mock-api?route=providers` |
| Confirm password | `POST /mock-api?route=authorize` with `{password, payload}` |
| Save | `PUT /mock-api?route=providers` with `{proof, payload}` |

For real account sign-in, see [HAX authentication setup](hax-authentication.md).
Account mode adds route=authentication, route=login, and route=logout operations
on the same local endpoint.

The public demo password is `demo-password`. It simulates password confirmation.
Each HttpOnly, SameSite cookie identifies an isolated demo session. Same-origin
JSON requests and a custom request header are required for writes. The server
binds a random, single-use, 60-second proof to that session and the canonical
payload hash. Wrong passwords, expired/reused proofs, changed payloads, stale
revisions, and invalid fields are rejected. SQLite transactions serialize writes and consume proofs with the configuration
update, including across local server processes.

Saved data survives browser reloads and server restarts with the same cookie and
encryption key. It expires after 30 minutes of session inactivity. Use sample
secrets. Configuration and encrypted credential records are stored in a private
SQLite database. The AES-256-GCM key is supplied separately. HAX account authentication is available through the configured adapter. OAuth
authorization and App Store integration remain pending. The mock endpoints depend on the development server and require replacement
for a hosted production deployment. The existing HAX endpoint requires integration
and agreement on compatibility before adopting this proposal.

## Definitions and configuration

`schema/provider-definition.schema.json` describes provider definitions. The form
uses the definitions in `lib/provider-schema.js`. A definition identifies its
authentication type and any number of named fields. Password fields are secrets.
Built-in definitions are owned by the server catalog. Administrators change their
configuration, including enabled status and credentials. Custom definitions are
created from approved authentication templates. Plugins would register additional
templates through a server-side registry, which remains future work.

The first custom API-key template exposes two independently named credentials.
OAuth configuration contains client ID, client secret, authorization URL, token
URL, scopes, endpoint, and optional model. Actual OAuth redirect, state/PKCE,
callback, token exchange, refresh, and revocation require server implementation.

## Read

Proposed `GET /system/api/v1/configuration/providers` requires an authenticated
administrator. Return `Cache-Control: no-store`. The JSON response contains
`schemaVersion`, integer `revision`, `definitions`, and `settings`.

An example entry in `settings` follows.

```json
{
  "youtube": {
    "enabled": true,
    "values": {},
    "configuredSecrets": ["apiKey"]
  }
}
```

Secret values are omitted from reads. Non-secret values such as endpoint, model,
and OAuth client ID are returned in `values`. `configuredSecrets` is display
metadata and cannot authorize or prove the presence of a secret on save.

## Save and delete

Proposed `PUT /system/api/v1/configuration/providers` replaces the complete
configuration using a revision precondition. The browser sends `schemaVersion: 1`,
`revision`, `customProviders`, and `settings`. `customProviders` contains only
`id`, `name`, and `authType`. The server constructs their field definitions from
approved templates. Built-in definitions are never accepted from the browser.

```json
{
  "schemaVersion": 1,
  "revision": 3,
  "customProviders": [
    { "id": "custom-example", "name": "Example AI", "authType": "apiKey" }
  ],
  "settings": {
    "youtube": { "enabled": false, "values": {} },
    "vimeo": { "enabled": false, "values": {} },
    "giphy": { "enabled": false, "values": {} },
    "unsplash": { "enabled": false, "values": {} },
    "flickr": { "enabled": false, "values": {} },
    "anthropic": { "enabled": false, "values": {} },
    "custom-example": {
      "enabled": true,
      "values": {
        "apiKey": "sample-only",
        "secondaryApiKey": "sample-secondary",
        "endpoint": "https://example.com/api",
        "model": "example-model"
      }
    }
  }
}
```

Omitting a secret field preserves its stored value. An empty string explicitly
clears that credential. An enabled provider must satisfy its required fields
after merging preserved credentials. Disabling preserves credentials. Omitting
a custom provider from both collections deletes its configuration and secrets.
Every built-in entry must remain present. A successful response returns the
sanitized read representation and incremented revision. Unknown providers,
fields, duplicate IDs, or mismatched collections must be rejected.

Use 401 for missing authentication, 403 for insufficient permissions or invalid
authorization proof, 409 for stale revision, and 422 for invalid configuration.
Validation errors should identify provider ID and field without echoing secrets.
The UI keeps its draft when saving fails and offers reload on a revision conflict.

The HTTP adapter accepts `customProviders` and validates the wire format. It
reconstructs definitions from approved templates before calling the persistent
store. The frontend retains failed drafts and offers a reload action for session
expiry or revision conflicts. Reload explicitly replaces the current draft.

## Protected update flow

The following is the proposed server workflow, including the issue's September
feedback. The local mock demonstrates proof binding, expiration, and consumption.
Transactional persistence and a configurable HAX account adapter are implemented
locally. See [HAX authentication setup](hax-authentication.md) for account ownership
and permission configuration.

```mermaid
sequenceDiagram
  actor Admin
  participant UI
  participant API
  participant Store
  Admin->>UI: Edit provider settings
  UI->>UI: Validate fields and build exact save payload
  Admin->>UI: Confirm password
  UI->>API: POST /configuration/providers/authorize with password and intended payload
  API->>API: Verify administrator session, CSRF protection, and password
  API->>API: Bind random proof to user, session, action, revision, and canonical payload hash
  API-->>UI: Opaque single-use proof with expiry
  UI->>API: PUT providers with same payload and proof
  API->>API: Check identity, binding, unused proof, and current time before expiry
  API->>Store: Transactionally check revision, validate, store secrets, consume proof
  Store-->>API: Commit new revision
  API-->>UI: Sanitized settings and revision
```

Expiry compares current time against an absolute expiry timestamp. The server
must consume the proof in the same transaction as the update, preventing replay
and concurrent reuse. Changing the payload after password confirmation requires
a new proof. A response lost after a committed save requires a sanitized reload
to reconcile state before another authorization attempt.

## Storage and compatibility

The local adapter persists non-secret configuration with a schema version and
revision in private SQLite storage. It encrypts credential records with
AES-256-GCM and a separately supplied key, keeping secret references in provider
configuration. See the storage design for setup, recovery, and deployment limits. Restrict access to the service
identity and administrator operations. Exclude credentials from static build
output, Git, browser storage, request logs, error messages, and read responses.
Removal must delete referenced secrets with consistent retry/recovery semantics.

Before integration, define migration from the legacy flat key map, test existing
callers, and ensure explicit disable overrides legacy configuration fallback.
Provider availability must be enforced by App Store generation and server-side
requests. Outbound endpoints need an explicit server policy before enabling
requests to custom URLs. These integration decisions remain open for team review.


## Standalone HAX App Store integration

`GET /mock-api?route=app-store` uses the saved enabled flags and configured-secret
metadata to produce the App Store consumed by `editor.html`. YouTube uses HAX's
normal browse/resultMap schema, with a same-origin broker connection. The response
contains no API key. `video-player` is registered for video insertion.

`GET /mock-api?route=youtube-search&q=...` requires the same session and checks the
currently saved YouTube enabled flag before resolving its key on the server.
The target is fixed to Google's YouTube search endpoint. Browser-supplied API
keys and target URLs cannot override it. Blank queries return empty results;
sample keys and invalid inputs return 422. Upstream failures return a sanitized
502 or 429 response without Google's raw error body. Successful results contain
only the video metadata HAX needs. Google handles real key validity and quota.
[YouTube search API documentation](https://developers.google.com/youtube/data/reference/rest/v3/search/list).

Reloading the standalone editor picks up saved provider-list changes. Already-open
editors are also blocked by the broker immediately after a provider is disabled.
CMS backend integration, remaining service adapters, and a valid-key live YouTube
search check are pending.
