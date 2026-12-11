# Passkey demo source

Source: https://github.com/bpark5/haxcms-passkey-demo

Revision inspected: `46754aa6a65f351766b3c219f12a0b7cc07a2fc0`.

Original component copyright 2026 Brandon Park. Licensed under Apache-2.0; the license is included here. HAX styles retain their Penn State copyright notices.

Integration modifications: embed the account interface in the existing save dialog, use the same-origin `/demo-api` endpoint, and add fresh, single-use passkey verification bound to the SHA-256 digest of the pending provider settings. API key values are never sent to this passkey service. The project supplies a Postgres-backed state adapter instead of requiring a second Redis database. The original signup, sign-in, enrollment, rename, removal and optional email recovery flows remain available.

Passkey accounts belong to this standalone demo domain, separately from HAX accounts. This does not turn browser-tab provider settings into server-protected account storage. The demo-password fallback remains available. Email recovery requires the upstream Resend environment variables; without them its controls are omitted.
