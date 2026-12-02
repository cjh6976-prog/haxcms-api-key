// Shared normalization and validation for in-memory tests and the storage adapter.
import { defaults, customDefinition, validateSettings } from './provider-schema.js'

export class MockProviderApi {
  #definitions = structuredClone(defaults)
  #settings = Object.fromEntries(defaults.map(item => [item.id, { enabled: false, values: {} }]))
  #revision = 0

  constructor(state) {
    if (state) {
      this.#definitions = structuredClone(state.definitions)
      this.#settings = structuredClone(state.settings)
      this.#revision = state.revision
    }
  }

  // Server-only state transfer for the encrypted persistence adapter.
  exportState() {
    return structuredClone({ definitions: this.#definitions, settings: this.#settings, revision: this.#revision })
  }

  credential(provider, field) {
    const setting = this.#settings[provider]
    if (!setting?.enabled || !setting.values[field]) throw Object.assign(new Error('YouTube is disabled or its API key is missing. Update and save the provider settings.'), { status: 403 })
    return setting.values[field]
  }

  read() {
    const settings = {}
    for (const provider of this.#definitions) {
      const stored = this.#settings[provider.id]
      if (!stored) continue
      const values = { ...stored.values }
      const configuredSecrets = []
      for (const field of provider.fields.filter(field => field.type === 'password')) {
        if (values[field.name]) configuredSecrets.push(field.name)
        delete values[field.name]
      }
      settings[provider.id] = { enabled: stored.enabled, values, configuredSecrets }
    }
    return { schemaVersion: 1, revision: this.#revision, definitions: structuredClone(this.#definitions), settings }
  }

  save({ revision, definitions, settings }) {
    if (revision !== this.#revision) throw new Error('Settings changed. Reload settings before saving again.')
    // Built-ins come from the trusted catalog. Custom definitions are reconstructed.
    const custom = definitions.filter(item => !item.builtin && settings[item.id]).map(item => {
      if (!/^custom-[\w-]+$/.test(item.id) || typeof item.name !== 'string' || !item.name.trim() || item.name.length > 80) throw new Error('Invalid custom provider')
      return customDefinition(item.id, item.name.trim(), item.authType)
    })
    const nextDefinitions = [...structuredClone(defaults), ...custom]
    if (new Set(nextDefinitions.map(item => item.id)).size !== nextDefinitions.length) throw new Error('Duplicate provider ID')
    const nextSettings = {}
    for (const provider of nextDefinitions) {
      const draft = settings[provider.id]
      if (!draft || typeof draft.enabled !== 'boolean') throw new Error(`Missing settings for ${provider.name}`)
      const values = {}
      for (const field of provider.fields) {
        const value = draft.values[field.name]
        if (value !== undefined && typeof value !== 'string') throw new Error('Field values must be strings')
        // Omitted secret preserves it, empty string explicitly clears it.
        if (field.type === 'password' && value === undefined) {
          values[field.name] = this.#settings[provider.id]?.values[field.name] || ''
        } else {
          values[field.name] = (value || '').trim()
        }
      }
      nextSettings[provider.id] = { enabled: draft.enabled, values }
    }
    const invalid = validateSettings(nextDefinitions, nextSettings)
    if (invalid) throw new Error(invalid.message)
    this.#definitions = nextDefinitions
    this.#settings = nextSettings
    this.#revision += 1
    return this.read()
  }
}
