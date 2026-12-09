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
  return {
    authentication: async () => ({ mode: 'demo', authenticated: true, user: 'Review' }),
    read: async () => api.read(),
    authorize: async (password, payload) => {
      if (password !== 'demo-password') fail('Use demo-password to confirm this review change.')
      const definitions = [...defaults, ...payload.customProviders.map(item => customDefinition(item.id, item.name, item.authType))]
      if (payload.revision !== api.read().revision) fail('Settings changed. Reload before saving.')
      confirmation = { token: crypto.randomUUID(), payload: JSON.stringify(payload), expires: Date.now() + 60000 }
      return { proof: confirmation.token, expiresAt: confirmation.expires }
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
