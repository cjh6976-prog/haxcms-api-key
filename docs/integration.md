# HAX integration handoff

This repository contains the API-key settings component and a local server for
development and contract testing. The component is the implementation to embed.
Your HAX deployment supplies the authenticated API and chooses the ownership
scope of provider settings.

## Component entry point

Import `hax-api-key-settings.js` using the host's existing JavaScript module and
package resolution. It uses Lit and HAX DDD. Configure its `api` JavaScript
property before appending it to the document. A missing client shows a
configuration error and makes no API requests.

```js
import './hax-api-key-settings.js'
import { createProviderClient } from './lib/provider-client.js'

export function mountProviderSettings(container, endpoints, getHaxHeaders) {
  const settings = document.createElement('hax-api-key-settings')
  settings.api = createProviderClient({
    endpoints,
    headers: getHaxHeaders,
    credentials: 'same-origin',
  })
  container.appendChild(settings)
  return settings
}
```

The host supplies endpoint URLs and a function that returns its current
authentication and CSRF headers. That function is called for each request so
token changes take effect. The client JSON-encodes request bodies, requests
uncached responses, and preserves HTTP failure status codes. It adds no local
test header by default. For a cross-origin deployment the host can explicitly
choose `credentials: 'include'` and configure its server's CORS policy.

An endpoint can be a URL string or `{ url, method }`. The following are proposed
integration paths. The professor needs to implement or map them in the CMS.

```js
const endpoints = {
  authentication: '/system/api/v1/configuration/providers/session',
  read: '/system/api/v1/configuration/providers',
  authorize: '/system/api/v1/configuration/providers/authorize',
  save: {
    url: '/system/api/v1/configuration/providers',
    method: 'PUT',
  },
}
```

The existing HAX flat API-key endpoint does not implement the versioned provider
contract automatically. Its payload, secret handling, and enabled flags require
an adapter or a backend change. The component's local endpoint remains
`/mock-api`, configured explicitly by `lib/local-settings.js` for `index.html`.

## Client methods and data

The host may supply its own `api` object instead of using `createProviderClient`.
This is appropriate when it already has login/session helpers or different
request envelopes. The required methods return promises.

| Method | Result |
| --- | --- |
| `authentication()` | `{ mode: 'hax', authenticated: true, user }` or `{ mode: 'hax', authenticated: false }` |
| `read()` | Sanitized version 1 provider snapshot |
| `authorize(password, payload)` | `{ proof, expiresAt }` with absolute expiry in epoch milliseconds |
| `save(proof, payload)` | New sanitized snapshot after a committed save |

Optional `login(username, password)` and `logout()` methods enable the component's
account form and Sign out button. They return the same authentication-state
format. When they are omitted, HAX owns sign-in and sign-out. The component emits
an authentication-required event when needed and offers no embedded password
login form. A 401 response also requests host authentication.

The HTTP client factory takes the matching four required endpoints and optional
login/logout endpoints. Its defaults are GET for authentication/read, POST for
authorize/login/logout, and PUT for save. For a response envelope, supply
`normalizeResponse(operation, data)` and return the contract value. A custom
client can adapt request shapes as well. Any adapter must enforce access on the
server; client authentication state is presentation data.

Read and save responses are validated before rendering or emitting snapshots.
Definitions require unique IDs and text, URL, or password fields. Snapshot values
contain only declared non-secret fields. Password-field values in a read/save
response are rejected. Stored credential presence is represented by
`configuredSecrets`. See the [OpenAPI contract](openapi.json) and
[provider definition schema](../schema/provider-definition.schema.json).

The save payload contains `schemaVersion`, `revision`, `customProviders`, and
`settings`. Omitted credential fields preserve existing values. Empty strings
clear them. Explicit disable preserves credentials and must override legacy
configuration fallback. Custom providers omitted from both collections are
removed. Built-in definitions come from the server catalog and cannot be edited
or deleted by this form.

## Host events

Events bubble and cross shadow boundaries. Attach listeners to the component.

| Event | Detail |
| --- | --- |
| `hax-api-key-settings-loaded` | `{ snapshot }` after a validated read |
| `hax-api-key-settings-saved` | `{ snapshot }` after a successful save |
| `hax-api-key-settings-change` | `{ dirty }` when draft/saved state changes |
| `hax-api-key-settings-authentication-required` | Empty object; invoke HAX sign-in |
| `hax-api-key-settings-error` | `{ operation, message, status? }` for load/save failures |

Snapshots are sanitized. Change events expose dirty state without draft credential
values. Error responses must also omit credentials and request-body content.
`status` is present when an HTTP response supplied it. HAX can use the saved event
to invalidate its App Store cache. Replacing
the `api` property resets the component's draft and ignores late responses from
the previous client. A request already accepted by the old server may still
commit there. Call `settings.load()` to explicitly reload saved state; that
replaces the current draft. The `dirty` getter supports host navigation checks.

The optional `editor-url` attribute, or `editorUrl` property, adds a link to a
host-supplied editor test page. It is blank by default. Local bootstrap code sets
it to `/editor.html`. The production component has no automatic editor link.

## Backend work for the CMS

1. Decide whether settings belong to an installation, site, or user and bind every
   read, proof, and save to that scope. The local account adapter uses installation
   plus username, while anonymous test sessions expire after 30 minutes.
2. Map HAX session, permission, and CSRF checks to the contract. Verify the account
   password before issuing a time-limited proof bound to the exact action, scope,
   revision, and payload. Consume it once with the update transaction.
3. Implement or adopt private persistent storage and secret references. The local
   SQLite adapter and separate key file are a reference implementation. Provision
   the deployment's storage, key management, rotation, and backup handling.
4. Migrate legacy flat keys and preserve existing callers. Enforce explicit disable
   in App Store generation and every provider broker request.
5. Connect the saved catalog to HAXcms's `generateAppStore` flow. Reuse the YouTube
   broker/definition pattern in `lib/provider-app-store.js` and add the remaining
   provider adapters as needed. Keep credentials on the server.

The root development page explicitly uses `localProviderClient`. Its
`demo-password` is a public test credential. The optional HAX account proxy is
configured through environment variables described in
[hax-authentication.md](hax-authentication.md). The browser component imports
neither the SQLite adapter nor the server's encryption-key configuration.

## Verified and pending

Automated and browser checks cover the local request/save flow, encrypted storage,
restart recovery, proof binding/replay, endpoint configuration, snapshot
validation, and standalone HAX YouTube registration and insertion using fixture
results. Existing data created by the local server uses the same version 1 format.

HAXcms integration paths above are proposed. Live sign-in against the intended
deployment and live YouTube search with a real key remain unverified. OAuth fields
configure a connection; authorization redirects, token exchange/refresh, plugin
template registration, and service adapters beyond YouTube remain integration
work. `vercel dev` runs the local harness. Production Vercel hosting requires a
production build and durable backend deployment.
