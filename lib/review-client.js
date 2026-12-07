import { MockProviderApi } from './mock-provider-api.js'
import { defaults, customDefinition } from './provider-schema.js'

const storageName = 'hax-provider-review-v1'
const fail = message => { throw new Error(message) }

function sampleOnly(definitions, settings) {
  for (const provider of definitions) {
    for (const field of provider.fields.filter(item => item.type === 'password')) {
      const value = settings[provider.id]?.values?.[field.name]
      if (value && !value.startsWith('sample-')) fail('This public review accepts sample credentials only. Enter a value starting with sample-.')
    }
  }
}

export function createReviewClient(storage) {
  let api = new MockProviderApi()
  try {
    const state = JSON.parse(storage?.getItem(storageName) || 'null')
    if (state) {
      sampleOnly(state.definitions, state.settings)
      api = new MockProviderApi(state)
    } else {
      const state = api.exportState()
      state.settings.youtube = { enabled: true, values: { apiKey: 'sample-youtube-review' } }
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
      sampleOnly(definitions, payload.settings)
      if (payload.revision !== api.read().revision) fail('Settings changed. Reload before saving.')
      confirmation = { token: crypto.randomUUID(), payload: JSON.stringify(payload), expires: Date.now() + 60000 }
      return { proof: confirmation.token, expiresAt: confirmation.expires }
    },
    save: async (proof, payload) => {
      if (!confirmation || confirmation.token !== proof || confirmation.expires <= Date.now() || confirmation.payload !== JSON.stringify(payload)) fail('Confirm this change again before saving.')
      const definitions = [...defaults, ...payload.customProviders.map(item => customDefinition(item.id, item.name, item.authType))]
      sampleOnly(definitions, payload.settings)
      const snapshot = api.save({ revision: payload.revision, definitions, settings: payload.settings })
      confirmation = null
      try { storage?.setItem(storageName, JSON.stringify(api.exportState())) } catch { /* Review still works in memory when browser storage is unavailable. */ }
      return snapshot
    },
    searchYouTube: async q => ({
      items: q.trim() ? [{ id: { videoId: 'LrS7dqokTLE' }, snippet: { title: 'HAX sample video', description: 'Sample result for reviewing video insertion. Live YouTube search is available in the integrated version.', channelTitle: 'HAX', thumbnails: { default: { url: 'https://i.ytimg.com/vi/LrS7dqokTLE/default.jpg' } } } }] : [],
      pageInfo: { totalResults: q.trim() ? 1 : 0 },
    }),
  }
}

let storage
try { storage = globalThis.sessionStorage } catch { /* Private browser policy. */ }
export const reviewClient = createReviewClient(storage)
