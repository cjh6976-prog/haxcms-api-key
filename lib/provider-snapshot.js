function object(value) {
  return value && typeof value === 'object' && !Array.isArray(value)
}

function keys(value, allowed) {
  return object(value) && Object.keys(value).every(key => allowed.includes(key))
}

export function validateAuthenticationState(data) {
  if (!['hax', 'demo'].includes(data?.mode) || typeof data.authenticated !== 'boolean' ||
      (!data.authenticated && data.mode !== 'hax') ||
      (data.authenticated && (typeof data.user !== 'string' || !data.user))) throw new Error('The provider API returned an invalid account response.')
  return structuredClone(data)
}

export function validateProviderSnapshot(snapshot) {
  const fail = () => { throw new Error('The provider API returned an invalid or unsanitized settings snapshot.') }
  if (!keys(snapshot, ['schemaVersion', 'revision', 'definitions', 'settings']) || snapshot.schemaVersion !== 1 || !Number.isSafeInteger(snapshot.revision) || snapshot.revision < 0 ||
      !Array.isArray(snapshot.definitions) || !snapshot.definitions.length || !object(snapshot.settings)) fail()
  const ids = new Set()
  for (const definition of snapshot.definitions) {
    if (!keys(definition, ['id', 'name', 'builtin', 'authType', 'fields']) || typeof definition.id !== 'string' || !definition.id || ids.has(definition.id) ||
        typeof definition.name !== 'string' || typeof definition.builtin !== 'boolean' ||
        !['apiKey', 'oauth2'].includes(definition.authType) || !Array.isArray(definition.fields)) fail()
    ids.add(definition.id)
    const fields = new Map()
    for (const field of definition.fields) {
      if (!keys(field, ['name', 'label', 'type', 'required']) || typeof field.name !== 'string' || !field.name || fields.has(field.name) ||
          typeof field.label !== 'string' || !['text', 'url', 'password'].includes(field.type) ||
          (field.required !== undefined && typeof field.required !== 'boolean')) fail()
      fields.set(field.name, field)
    }
    const setting = snapshot.settings[definition.id]
    if (!keys(setting, ['enabled', 'values', 'configuredSecrets']) || typeof setting.enabled !== 'boolean' || !object(setting.values) || !Array.isArray(setting.configuredSecrets)) fail()
    for (const [name, value] of Object.entries(setting.values)) {
      if (!fields.has(name) || fields.get(name).type === 'password' || typeof value !== 'string') fail()
    }
    if (setting.configuredSecrets.some(name => fields.get(name)?.type !== 'password')) fail()
  }
  if (Object.keys(snapshot.settings).some(id => !ids.has(id))) fail()
  return structuredClone(snapshot)
}
