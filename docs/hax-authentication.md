# Connecting a HAX account

A HAX installation is the running HAX website that owns your username and
password. Its URL is separate from the standalone API-key prototype. For example,
HAX may run at `http://localhost:3000` while this project runs at
`http://localhost:3003`.

The settings panel reference project also uses mock authentication. This adapter
uses the real Node HAX endpoints found in the local HAX source.

| Action | HAX request |
| --- | --- |
| Check username and password | `POST /system/api/v1/session/login` |
| Verify token and obtain identity | `GET /system/api/v1/session` with a bearer token |

The login response must contain a JWT string. The session response must contain
`authenticated: true` and the validated `user` name. The adapter obtains identity
from the session endpoint, then checks the configured administrator list. It
verifies the token with HAX on every protected request. HAX handles account
password verification and its existing authentication rate limits.

## Server setup

Start your HAX installation using its normal development instructions. In a
PowerShell terminal for this separate project, set the installation address and
the actual HAX usernames permitted to manage provider settings.

```powershell
$env:HAX_PROVIDER_URL = "http://localhost:3000"
$env:HAX_PROVIDER_ADMINS = "your-hax-username"
vercel dev --listen 3003
```

Use the installation's base URL, including any installation path prefix. Replace
`your-hax-username` with the real account name. Multiple permitted names can be
comma-separated. This list is server configuration because the inspected HAX
session response supplies identity without an administrator-role claim. The
adapter fails if a HAX URL is configured without permitted administrators.

Sign in on the settings page with your HAX username and password. The server
sends credentials directly to the configured HAX login endpoint. Remote HAX URLs
must use HTTPS. Plain HTTP is supported for loopback local development. Redirects
are rejected, and requests have a timeout. Installation URLs and administrator
names are configured on the server, which prevents browser-supplied login targets.

Password confirmation during Save verifies the signed-in account's password
again with HAX, then issues the existing payload-bound, single-use proof. The
public `demo-password` is accepted only in demo mode. Starting without
`HAX_PROVIDER_URL` keeps the existing sample-data demo mode.

## Sessions and ownership

The browser receives an opaque HttpOnly, SameSite cookie. HAX bearer tokens are
encrypted in private SQLite storage using the existing storage key. Passwords
are forwarded for verification and never written to storage. Token values are
omitted from browser responses. The prototype does not forward HAX refresh-token
cookies to the browser or implement token refresh.

Local authentication sessions last up to 15 minutes, and HAX may expire or revoke
its token sooner. Password confirmation renews the local session using the fresh
HAX access token. A later sign-in to the same HAX installation and username opens
the same saved settings. The owner key includes both the installation address and
verified username. Different accounts and installations have separate settings.
Saved account settings remain after local session expiry and sign-out. Existing
anonymous demo settings retain their original 30-minute lifetime and are not
automatically imported into an account.

Confirmation proofs belong to the individual authenticated browser session.
Another session or account cannot reuse them. Sign-out deletes that local session,
its encrypted access token, and outstanding proof, then clears browser drafts.
It leaves the user's HAX website session and saved provider settings available.
If a session expires during Save, the UI offers sign-in and retains the draft for
the same account. Signing into another account loads that account's saved settings.

## Verification and integration limits

Automated tests use an HTTP fixture with the inspected HAX login/session response
shapes. They cover login, password confirmation, account isolation, logout,
upstream rejection, and token redaction/encryption. A real installation URL and
account are needed to verify sign-in end to end against the intended HAX server.

Provider configuration continues to live in this prototype's private SQLite
database. Connecting it to HAX's provider storage, App Store generation, plugin
catalog, and institutional single sign-on remains integration work. Production
hosting also requires deployment storage and key management.
