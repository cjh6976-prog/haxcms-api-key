import { startAuthentication } from '@simplewebauthn/browser'

export async function confirmSettingsWithPasskey(payload, { fetchImpl = fetch, authenticate = startAuthentication } = {}) {
  const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify(payload)))
  const payloadHash = [...new Uint8Array(bytes)].map(byte => byte.toString(16).padStart(2, '0')).join('')
  async function request(path, body) {
    const response = await fetchImpl('/demo-api/settings/' + path, {
      method: 'POST', credentials: 'same-origin', cache: 'no-store',
      headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    })
    const data = await response.json()
    if (!response.ok) throw new Error(data.message || 'Passkey verification failed. Try again.')
    return data
  }
  const optionsJSON = await request('options', { payloadHash })
  let assertion
  try { assertion = await authenticate({ optionsJSON }) }
  catch { throw new Error('Passkey confirmation was canceled or could not complete. Try again or use the demo password.') }
  const result = await request('verify', { payloadHash, assertion })
  if (result.verified !== true || result.payloadHash !== payloadHash) throw new Error('Passkey confirmation did not match these changes.')
}
