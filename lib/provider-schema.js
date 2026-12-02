export const authFields = {
  apiKey: [
    { name: 'apiKey', label: 'API key', type: 'password', required: true },
    { name: 'secondaryApiKey', label: 'Additional API key (optional)', type: 'password' },
  ],
  oauth2: [
    { name: 'clientId', label: 'Client ID', type: 'text', required: true },
    { name: 'clientSecret', label: 'Client secret', type: 'password', required: true },
    { name: 'authorizationUrl', label: 'Authorization URL', type: 'url', required: true },
    { name: 'tokenUrl', label: 'Token URL', type: 'url', required: true },
    { name: 'scopes', label: 'Scopes (space separated)', type: 'text' },
  ],
}

const connectionFields = [
  { name: 'endpoint', label: 'API endpoint', type: 'url', required: true },
  { name: 'model', label: 'Model (optional)', type: 'text' },
]

export function customDefinition(id, name, authType) {
  if (!Object.hasOwn(authFields, authType)) throw new Error('Unsupported authentication type')
  return { id, name, builtin: false, authType, fields: [...authFields[authType], ...connectionFields] }
}

export const defaults = ['YouTube', 'Vimeo', 'GIPHY', 'Unsplash', 'Flickr', 'Anthropic'].map(name => ({
  id: name.toLowerCase(), name, builtin: true, authType: 'apiKey',
  fields: [authFields.apiKey[0], ...(name === 'Anthropic' ? connectionFields : [])],
}))

export function validateSettings(definitions, settings) {
  for (const provider of definitions) {
    const setting = settings[provider.id]
    if (!setting || !setting.enabled) continue
    for (const field of provider.fields) {
      const value = (setting.values[field.name] || '').trim()
      const configured = field.type === 'password' && setting.configuredSecrets?.includes(field.name)
      if (field.required && !value && !configured) return { id: provider.id, message: `Enter ${field.label} for ${provider.name}.` }
      if (field.type === 'url' && value) {
        try {
          if (new URL(value).protocol === 'https:') continue
        } catch { /* Report the same field error for malformed URLs. */ }
        return { id: provider.id, message: `Enter an HTTPS URL for ${field.label} in ${provider.name}.` }
      }
    }
  }
  return null
}
