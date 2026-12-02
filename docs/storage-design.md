# Proposed provider storage

This document describes local encrypted storage for issue #2837. The running
demo uses a private SQLite database with a separately supplied encryption key. The files under `examples` contain
sample data for review and validation.

## Data boundaries

| Representation | Contents | Location |
| --- | --- | --- |
| Update payload | Enabled flags, non-secret values, new or cleared credentials | Same-origin request body |
| Read snapshot | Definitions, enabled flags, non-secret values, configured secret names | API response |
| Stored configuration | Version, revision, custom provider identities, non-secret values, secret references | Private transactional server store |
| Credential record | Secret value and version associated with a secret reference | Managed secret store or authenticated encrypted server store |

The wire contract is in [openapi.json](openapi.json). The persisted configuration
shape is in [provider-storage.schema.json](../schema/provider-storage.schema.json).
Compare [the update example](../examples/providers-update.json) with
[the storage example](../examples/providers-storage.json). They cover YouTube, an
AI endpoint and model, a custom service with two credentials, and an OAuth client.

`schemaVersion` identifies a storage format. `revision` changes on each successful
configuration update and is checked before committing. The server owns built-in
definitions and derives custom definitions from approved templates. Fields such
as endpoint, model, OAuth client ID, authorization URL, token URL, and scopes are
non-secret configuration. API keys, client secrets, access tokens, and refresh
tokens are held behind secret references. Access and refresh tokens reserve space
for future OAuth authorization work.

The `secret://` references in the example are internal identifiers. The server
resolves them using its secret-store adapter. They are never sent in public
snapshots and must be scoped to the installation, provider, credential field, and
version. The secret-store adapter must enforce that scope on every lookup.

## Create and update

1. Authenticate the administrator and validate the exact request against the
   catalog, including allowed field names, authentication type, and endpoint policy.
2. Check the confirmation proof, its expiry, session binding, and payload hash.
3. Resolve omitted credentials from the current committed configuration. An omitted
   credential preserves its value. An empty string requests its removal. A new
   non-empty value creates a new credential version.
4. Validate the merged configuration. Enabled providers require their mandatory
   credentials. Explicit disable overrides any legacy fallback while preserving
   existing credentials.
5. Stage new secret records, then atomically check the old revision, publish the
   new configuration revision, and consume the proof. With a separate secret store,
   use a database transaction for configuration, proof consumption, and an outbox
   of cleanup actions. Publish references only after staging succeeds.
6. Retry cleanup of unreferenced staged records after a failed commit and obsolete
   credential versions after a successful commit. Reads use only committed references.

Concurrent updates must use a transactional revision condition. Only one save
using a given revision and proof can commit. The SQLite adapter implements these outcomes across local development-server
processes. Credential records and configuration share a database, so their
updates and deletions commit together without a separate cleanup outbox.

## Clear, disable, and remove

Clearing a required credential requires disabling its provider or supplying a
replacement. Disabling retains credentials. Removing a custom provider omits it
from both update collections and removes its configuration and credential access
in the committed revision. Cleanup of the physical credential records is retried
through the outbox. Retention in backups follows the deployment's approved policy.
Built-in definitions remain in the catalog and cannot be deleted through this API.

## Protection and recovery

The implementation must use a private store outside the web root. Keep storage
files, secret-store credentials, encryption keys, and backups outside Git and static
build output. Redact request bodies and secrets from application and platform logs.
Authorize server reads and updates through the installation's account system.

Use a managed secret store, or authenticated encryption with a separately managed
key. An encrypted implementation needs fresh nonces, key identifiers, authenticated
context binding, key rotation, and recovery procedures. The implemented local adapter uses AES-256-GCM, fresh 12-byte nonces, 16-byte
authentication tags, and authenticated context containing the session, provider,
field, reference, schema version, and key fingerprint. It checks the key fingerprint
on open and fails on a wrong key or modified ciphertext. Key rotation and managed
secret-store integration remain future deployment work.

The JSON Schema checks the persisted shape and excludes plaintext credential
fields. Semantic checks also need to verify catalog membership, field compatibility,
matching custom-provider collections, unique IDs, secret-reference ownership and
existence, and required credentials. JSON Schema alone cannot prove those conditions.

When migrating the legacy flat key map, preserve each provider's key as a secret
record, create the corresponding reference, and retain availability for configured
providers. Migration needs a backup, explicit format detection, and retry-safe
version checks. Test old callers and configuration fallback before enabling it in
HAX. Plugin-defined provider catalogs and App Store integration remain pending.


## Local setup and recovery

Run `npm run setup:storage` once before `npm start` or `vercel dev`. The defaults
are `../.hax-api-key-data/providers.sqlite` and the separate key file
`../.hax-api-key-keys/master.key`. Both paths are outside the web root. Environment
variables `HAX_PROVIDER_DATA_DIR`, `HAX_PROVIDER_KEY_FILE`, and `HAX_PROVIDER_KEY`
allow explicit private locations or a supplied base64-encoded 32-byte key.
The adapter sets private file modes on POSIX. On Windows, files inherit the parent
folder's ACLs, which need to restrict access to the local account.

Back up the database and preserve its original key through separate access controls.
Losing the key makes saved credentials unrecoverable. A missing or mismatched key
causes failure, and setup refuses to generate a replacement for an existing
database. An invalid saved configuration or failed authentication tag also causes
failure instead of resetting the saved state. Restart with the same paths and key
to recover existing sessions. Demo sessions and their encrypted credentials are
removed after 30 minutes of inactivity. This retention applies to anonymous demo sessions. HAX account settings are keyed
by verified installation and username and remain after authentication-session
expiry. Authentication-session rows hold encrypted HAX tokens and per-browser
confirmation proofs. Sign-out deletes those rows while retaining account settings.

The development server keeps these files outside its static root. The adapter
checks persisted shape against the storage schema. SQLite transactions atomically
replace configuration and encrypted records, advance revision, and consume the
proof. Local tests cover restart, concurrent processes, rollback, wrong keys,
modified ciphertext, secret clearing, and custom provider deletion.

This setup uses a writable local filesystem. Production Vercel deployment needs a durable storage service and deployment key
management. The configured HAX adapter handles administrator authentication.
The public sample password applies to demo mode.

The implementation uses Node's built-in SQLite and authenticated-encryption APIs.
[Node SQLite documentation](https://nodejs.org/api/sqlite.html),
[Node crypto documentation](https://nodejs.org/api/crypto.html).
