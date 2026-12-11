import { MockProviderApi } from './mock-provider-api.js'
import { defaults, customDefinition } from './provider-schema.js'
import { searchYouTube } from './provider-app-store.js'

const storageName = 'hax-provider-browser-v1'
const fail = message => { throw new Error(message) }

export function createBrowserClient(storage, fetchImpl = globalThis.fetch) {
  let api = new MockProviderApi()
  try {
    const state = JSON.parse(storage?.getItem(storageName) || 'null')
    if (state) {
      api = new MockProviderApi(state)
    }
  } catch { /* An invalid/expired browser review draft starts fresh. */ }
  let confirmation
  const issueConfirmation = payload => {
    if (payload.revision !== api.read().revision) fail('Settings changed. Reload before saving.')
    confirmation = { token: crypto.randomUUID(), payload: JSON.stringify(payload), expires: Date.now() + 60000 }
    return { proof: confirmation.token, expiresAt: confirmation.expires }
  }
  return {
    authentication: async () => ({ mode: 'demo', authenticated: true, user: 'Review' }),
    read: async () => api.read(),
    validate: async payload => {
      const youtube = payload.settings.youtube
      const key = youtube?.values?.apiKey
      if (!youtube?.enabled || !key) return
      const url = new URL('https://www.googleapis.com/youtube/v3/videos')
      url.search = new URLSearchParams({ key, part: 'id', id: 'LrS7dqokTLE' }).toString()
      let response
      try {
        response = await fetchImpl(url, { redirect: 'error', signal: AbortSignal.timeout(10000) })
      } catch { fail('Could not verify the YouTube API key. Check your connection and try again.') }
      if (!response.ok) {
        let reason
        try { reason = (await response.json()).error?.errors?.[0]?.reason } catch { /* Use the generic validation error. */ }
        if (['quotaExceeded', 'dailyLimitExceeded', 'rateLimitExceeded'].includes(reason) || response.status === 429) fail('This YouTube API key has reached its quota. Try again when the quota resets.')
        if (response.status >= 500) fail('YouTube is temporarily unavailable. Try verifying your key again later.')
        fail('Invalid YouTube API key or the key cannot access YouTube. Check the key, enable YouTube Data API v3, and check its website restrictions.')
      }
    },
    authorize: async (password, payload) => {
      if (password !== 'demo-password') fail('Use demo-password to confirm this review change.')
      return issueConfirmation(payload)
    },
    authorizePasskey: async payload => {
      const { confirmSettingsWithPasskey } = await import('./passkey-client.js')
      await confirmSettingsWithPasskey(payload)
      return issueConfirmation(payload)
    },
    save: async (proof, payload) => {
      if (!confirmation || confirmation.token !== proof || confirmation.expires <= Date.now() || confirmation.payload !== JSON.stringify(payload)) fail('Confirm this change again before saving.')
      const definitions = [...defaults, ...payload.customProviders.map(item => customDefinition(item.id, item.name, item.authType))]
      const snapshot = api.save({ revision: payload.revision, definitions, settings: payload.settings })
      confirmation = null
      try { storage?.setItem(storageName, JSON.stringify(api.exportState())) } catch { /* Review still works in memory when browser storage is unavailable. */ }
      return snapshot
    },
    searchYouTube: async (q, pageToken = '') => searchYouTube(api.credential('youtube', 'apiKey'), new URLSearchParams({ q, pageToken }), fetchImpl),
  }
}

let storage
try { storage = globalThis.sessionStorage } catch { /* Private browser policy. */ }
export const browserClient = createBrowserClient(storage)
