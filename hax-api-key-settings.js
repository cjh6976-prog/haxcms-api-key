import { html, css, LitElement } from 'lit'
import { repeat } from 'lit/directives/repeat.js'
import { DDDSuper } from '@haxtheweb/d-d-d/d-d-d.js'

import { customDefinition, validateSettings } from './lib/provider-schema.js'
import { validateProviderSnapshot, validateAuthenticationState } from './lib/provider-snapshot.js'

const providerWebsites = {
  youtube: 'https://www.youtube.com/',
  vimeo: 'https://vimeo.com/',
  giphy: 'https://giphy.com/',
  unsplash: 'https://unsplash.com/',
  flickr: 'https://www.flickr.com/',
  anthropic: 'https://www.anthropic.com/',
}

const providerGuides = {
  youtube: { credential: 'API key', portal: 'https://console.cloud.google.com/', docs: 'https://developers.google.com/youtube/data/getting-started', steps: ['Create or select a Google Cloud project.', 'Under APIs & Services → Library, enable YouTube Data API v3.', 'Under Credentials, choose Create credentials → API key. Restrict it to YouTube Data API v3.'] },
  vimeo: { credential: 'access token', portal: 'https://developer.vimeo.com/apps', docs: 'https://developer.vimeo.com/api/guides/start', steps: ['Sign in to Vimeo and create an API app with a name and description.', 'Open the app settings and generate a personal access token.', 'Choose only the permissions your integration needs. Use the token, not the client secret, in the API key field.'] },
  giphy: { credential: 'API key', portal: 'https://developers.giphy.com/dashboard/', docs: 'https://support.giphy.com/hc/en-us/articles/360020283431-Request-A-GIPHY-API-Key', steps: ['Sign in or create a GIPHY account.', 'Choose Create an App, select API, and provide your app details.', 'Copy the API key assigned to your app. Follow GIPHY’s process when requesting production access.'] },
  unsplash: { credential: 'Access Key', portal: 'https://unsplash.com/oauth/applications', docs: 'https://unsplash.com/documentation', steps: ['Sign in to Unsplash and register as a developer.', 'Create a new application and review the API guidelines.', 'Copy the application’s Access Key into the API key field. Keep the separate Secret Key private.'] },
  flickr: { credential: 'API key', portal: 'https://www.flickr.com/services/apps/create/apply/', docs: 'https://www.flickr.com/services/api/misc.api_keys.html', steps: ['Sign in to Flickr and apply for an API key.', 'Choose commercial or non-commercial use according to your project, then describe your app.', 'Once approved, copy the API key into the field below. Keep the app secret separate.'] },
  anthropic: { credential: 'API key', portal: 'https://platform.claude.com/', docs: 'https://platform.claude.com/docs/en/get-api-key', steps: ['Sign in or create a Claude Console account.', 'Open API keys and create a Developer API key for your workspace.', 'Copy the key when it is shown. Configure API billing or credits as required, then enter the endpoint and model required by your integration.'] },
}

export class HaxApiKeySettings extends DDDSuper(LitElement) {
  static properties = {
    definitions: { state: true }, settings: { state: true }, saved: { state: true },
    selected: { state: true }, message: { state: true },
    loading: { state: true }, loadError: { state: true }, busy: { state: true }, conflict: { state: true },
    authentication: { state: true },
    api: { attribute: false },
    editorUrl: { type: String, attribute: 'editor-url' },
    editingSecrets: { state: true },
    reviewMode: { type: Boolean, attribute: 'review-mode' },
    keyError: { state: true },
    keyValid: { state: true },
    passkeySetupOpen: { state: true },
    activityVisible: { state: true },
    browserMode: { type: Boolean, attribute: 'browser-mode' },
  }

  constructor() {
    super()
    this.api = null
    this.editingSecrets = {}
    this.reviewMode = false
    this.editorUrl = ''
    this.connectionGeneration = 0
    this.authentication = { mode: 'demo', authenticated: false }
    this.revision = 0
    this.definitions = []
    this.settings = {}
    this.saved = {}
    this.loading = true
    this.loadError = ''
    this.busy = false
    this.conflict = false
    this.selected = 'youtube'
    this.message = ''
    this.activityVisible = true
    this.activityStarted = Date.now()
  }

  updated(changes) {
    super.updated(changes)
    if (changes.has('busy') || changes.has('loading')) {
      clearTimeout(this.activityTimer)
      if (this.busy || this.loading) this.showActivity()
      else this.activityTimer = setTimeout(() => { this.activityVisible = false }, Math.max(0, 1200 - (Date.now() - this.activityStarted)))
    }
    if (changes.has('api')) {
      this.connectionGeneration += 1
      this.settings = {}
      this.saved = {}
      this.definitions = []
      this.pendingPayload = null
      this.draftOwner = null
      this.busy = false
      this.load()
    }
    if (changes.has('settings') || changes.has('saved')) this.notify('change', { dirty: this.dirty })
  }

  notify(name, detail) {
    this.dispatchEvent(new CustomEvent(`hax-api-key-settings-${name}`, { detail, bubbles: true, composed: true }))
  }

  showActivity() {
    clearTimeout(this.activityTimer)
    this.activityStarted = Date.now()
    this.activityVisible = true
  }

  applySnapshot(snapshot) {
    this.editingSecrets = {}
    snapshot = validateProviderSnapshot(snapshot)
    this.revision = snapshot.revision
    this.definitions = snapshot.definitions
    this.settings = snapshot.settings
    this.saved = structuredClone(this.settings)
    if (!this.settings[this.selected]) this.selected = this.definitions[0].id
    this.conflict = false
  }

  async load() {
    if (this.busy) return
    const api = this.api
    const generation = this.connectionGeneration
    this.loading = true
    this.loadError = ''
    try {
      if (!api || ['authentication', 'read', 'authorize', 'save'].some(name => typeof api[name] !== 'function')) throw new Error('Configure this component’s API client before loading provider settings.')
      const authentication = await api.authentication()
      if (generation !== this.connectionGeneration) return
      this.authentication = validateAuthenticationState(authentication)
      if (!this.authentication.authenticated) {
        this.notify('authentication-required', {})
        return
      }
      const snapshot = await api.read()
      if (generation !== this.connectionGeneration) return
      this.applySnapshot(snapshot)
      this.draftOwner = this.authentication.user
      this.message = 'Settings loaded.'
      this.notify('loaded', { snapshot: validateProviderSnapshot(snapshot) })
    } catch (error) {
      if (generation !== this.connectionGeneration) return
      if (error.status === 401) {
        this.authentication = { mode: 'hax', authenticated: false }
        this.message = error.message
        this.notify('authentication-required', {})
      } else this.loadError = error.message
      this.notify('error', { operation: 'load', message: error.message, status: error.status })
    } finally {
      if (generation === this.connectionGeneration) this.loading = false
    }
  }

  async signIn(event) {
    event.preventDefault()
    if (this.busy) return
    const api = this.api
    const generation = this.connectionGeneration
    const form = event.currentTarget
    const username = form.elements.namedItem('username').value
    const passwordInput = form.elements.namedItem('password')
    const password = passwordInput.value
    passwordInput.value = ''
    this.busy = true
    try {
      const account = validateAuthenticationState(await api.login(username, password))
      if (generation !== this.connectionGeneration) return
      if (this.draftOwner !== account.user || !this.definitions.length) {
        const snapshot = await api.read()
        if (generation !== this.connectionGeneration) return
        this.applySnapshot(snapshot)
      }
      this.authentication = account
      this.draftOwner = account.user
      this.message = 'Signed in to HAX.'
    } catch (error) {
      if (generation !== this.connectionGeneration) return
      this.message = error.message
    } finally {
      if (generation === this.connectionGeneration) this.busy = false
    }
  }

  async signOut() {
    if (this.busy) return
    const api = this.api
    const generation = this.connectionGeneration
    this.busy = true
    try {
      await api.logout()
      if (generation !== this.connectionGeneration) return
      this.authentication = { mode: 'hax', authenticated: false }
      this.settings = {}
      this.saved = {}
      this.definitions = []
      this.pendingPayload = null
      this.draftOwner = null
      this.selected = 'youtube'
      this.message = 'Signed out.'
    } catch (error) {
      if (generation !== this.connectionGeneration) return
      this.message = error.message
    } finally { if (generation === this.connectionGeneration) this.busy = false }
  }

  buildPayload() {
    const customProviders = this.definitions.filter(item => !item.builtin && this.settings[item.id])
      .map(({ id, name, authType }) => ({ id, name, authType }))
    const settings = Object.fromEntries(Object.entries(this.settings).map(([id, setting]) => [id, {
      enabled: setting.enabled, values: { ...setting.values },
    }]))
    return { schemaVersion: 1, revision: this.revision, customProviders, settings }
  }

  static styles = [super.styles, css`
    :host { display: block; color: #262626; font-family: var(--ddd-font-navigation, sans-serif); }
    * { box-sizing: border-box; }
    fieldset { border: 0; padding: 0; margin: 0; min-width: 0; }
    button, input, select { font: inherit; }
    select { width: 100%; padding: 12px; background: white; color: #262626; }
    button { cursor: pointer; }
    button:disabled { cursor: default; opacity: .45; }
    button:focus-visible, input:focus-visible { outline: 3px solid #005fa9; outline-offset: 3px; }
    .shell { max-width: 1120px; margin: 40px auto; border: 1px solid #ccc; background: white; }
    .breadcrumb { position: sticky; top: 0; z-index: 1200; display: flex; align-items: center; justify-content: space-between; padding: 18px 24px; background: var(--ddd-theme-default-coalyGray, #262626); color: white; font-size: 14px; }
    .key-label { display: flex; align-items: center; gap: 10px; font-weight: bold; margin: 16px 0 8px; }
    .key-status { display: inline-flex; align-items: center; gap: 8px; font-size: 14px; font-weight: normal; }
    button.action.retry { padding: 3px 9px; font-size: 13px; line-height: 1.4; min-height: 28px; width: auto; margin: 0; }
    .success-dot { width: 12px; height: 12px; border-radius: 50%; background: #43c76f; box-shadow: 0 0 0 3px rgb(67 199 111 / 20%); flex-shrink: 0; }
    .failure-dot { background: #b00020; box-shadow: 0 0 0 3px rgb(176 0 32 / 12%); }
    .activity { position: fixed; top: 0; left: 0; right: 0; height: 0; z-index: 1200; pointer-events: none; }
    .activity-track { position: absolute; top: 0; width: 100%; height: 4px; overflow: hidden; }
    .activity-track::after { content: ''; display: block; width: 35%; height: 100%; background: #43c76f; animation: activity-slide 1.3s ease-in-out infinite; }
    .activity-dot { position: absolute; right: 18px; top: 18px; width: 14px; height: 14px; border-radius: 50%; background: #43c76f; box-shadow: 0 0 0 5px rgb(67 199 111 / 25%); animation: activity-pulse 1s ease-in-out infinite alternate; }
    .activity-text { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); }
    @keyframes activity-slide { from { transform: translateX(-110%); } to { transform: translateX(390%); } }
    @keyframes activity-pulse { to { opacity: .5; } }
    @media (prefers-reduced-motion: reduce) { .activity-track::after { animation: none; width: 100%; } .activity-dot { animation: none; } }
    header { padding: 28px 32px; border-bottom: 1px solid #ddd; }
    h1 { font-size: 28px; margin: 0 0 10px; }
    h2 { font-size: 24px; margin: 0 0 10px; }
    p { line-height: 1.6; margin: 0; }
    .muted, .hint { color: #595959; }
    .demo { margin-top: 14px; font-size: 14px; }
    .workspace { display: grid; grid-template-columns: 260px 1fr; min-height: 480px; }
    nav { padding: 16px; background: #f5f5f5; border-right: 1px solid #ddd; }
    .provider { display: flex; justify-content: space-between; width: 100%; text-align: left; padding: 14px 12px; border: 0; background: transparent; color: inherit; border-radius: 4px; gap: 8px; }
    .provider[aria-current='true'] { background: #e2edf5; box-shadow: inset 3px 0 #005fa9; font-weight: bold; }
    .provider:hover { background: #e8e8e8; }
    .status { font-size: 12px; font-weight: normal; color: #595959; }
    .add { margin-top: 20px; width: 100%; }
    main { padding: 32px; min-width: 0; }
    .type { font-size: 13px; color: #595959; margin-bottom: 8px; }
    .toggle { display: flex; gap: 10px; align-items: center; margin: 28px 0; font-weight: bold; }
    input[type='checkbox'] { width: 20px; height: 20px; color-scheme: light; background-color: white; accent-color: #005fa9; }
    .field { display: block; margin: 22px 0; max-width: 560px; }
    .field span { display: block; margin-bottom: 9px; font-weight: bold; }
    input:not([type='checkbox']) { width: 100%; border: 1px solid #888; border-radius: 3px; padding: 12px; background: white; color: #262626; }
    .hint { font-size: 13px; margin-top: 10px; }
    .key-help { max-width: 560px; }
    .key-help > summary { padding: 8px 12px; font-size: 14px; line-height: 1.4; font-weight: 600; }
    .key-help > summary::after { font-size: 18px; }
    .key-help ol { padding-left: 24px; line-height: 1.5; }
    footer { display: flex; justify-content: space-between; align-items: center; gap: 16px; padding: 20px 32px; border-top: 1px solid #ddd; }
    .actions { display: flex; gap: 12px; }
    button.action { padding: 10px 18px; border: 1px solid #777; border-radius: 3px; background: white; color: #262626; }
    button.primary { background: var(--ddd-theme-default-link, #005fa9); border-color: transparent; color: white; }
    .remove { margin-top: 28px; }
    dialog { width: min(480px, calc(100vw - 32px)); max-height: 85dvh; overflow-y: auto; border: 1px solid #888; border-radius: 6px; padding: 28px; }
    .passkey-confirmation { margin-bottom: 24px; }
    .passkey-confirmation details { margin: 16px 0; }
    .passkey-confirmation summary { cursor: pointer; }
    dialog::backdrop { background: #0008; }
    dialog .actions { justify-content: flex-end; margin-top: 24px; }
    @media (max-width: 650px) {
      .shell { margin: 0; border: 0; }
      .workspace { grid-template-columns: 1fr; }
      nav { border-right: 0; border-bottom: 1px solid #ddd; display: flex; flex-wrap: wrap; gap: 4px; }
      .provider { width: auto; gap: 12px; }
      .add { width: auto; margin-top: 0; }
      header, main { padding: 24px; }
      footer { padding: 20px 24px; flex-wrap: wrap; }
    }
  `]

  get dirty() {
    return JSON.stringify(this.settings) !== JSON.stringify(this.saved)
  }

  updateSetting(name, value) {
    this.keyError = ''
    this.keyValid = false
    const current = this.settings[this.selected]
    const next = name === 'enabled' ? { ...current, enabled: value }
      : { ...current, values: { ...current.values, [name]: value } }
    this.settings = { ...this.settings, [this.selected]: next }
    this.message = ''
  }

  async save(event) {
    event.preventDefault()
    this.keyError = ''
    const invalid = validateSettings(this.definitions, this.settings)
    if (invalid) {
      this.selected = invalid.id
      for (const field of this.definitions.find(item => item.id === invalid.id).fields) {
        if (field.type === 'password') this.editingSecrets = { ...this.editingSecrets, [`${invalid.id}-${field.name}`]: true }
      }
      this.message = invalid.message
      return
    }
    if (this.busy) return
    const api = this.api
    const generation = this.connectionGeneration
    const payload = structuredClone(this.buildPayload())
    this.showActivity()
    this.busy = true
    this.message = 'Checking API key…'
    try {
      if (typeof api.validate === 'function') await api.validate(payload)
      if (generation !== this.connectionGeneration) return
      if (JSON.stringify(payload) !== JSON.stringify(this.buildPayload())) throw new Error('Settings changed. Save again to verify the new key.')
      this.keyValid = !!(this.browserMode && payload.settings.youtube?.enabled && payload.settings.youtube?.values?.apiKey)
      this.pendingPayload = payload
      this.message = ''
      this.renderRoot.querySelector('#confirm-save').showModal()
    } catch (error) {
      if (generation !== this.connectionGeneration) return
      this.pendingPayload = null
      if (this.browserMode) {
        this.selected = 'youtube'
        this.editingSecrets = { ...this.editingSecrets, 'youtube-apiKey': true }
        this.keyError = error.message
        this.keyValid = false
        this.message = ''
      } else this.message = error.message
      this.notify('error', { operation: 'validate', message: error.message })
    } finally {
      if (generation === this.connectionGeneration) this.busy = false
    }
  }

  async confirmSave(event, usePasskey = false) {
    event.preventDefault()
    if (this.busy) return
    this.showActivity()
    const api = this.api
    const generation = this.connectionGeneration
    const passwordInput = this.renderRoot.querySelector('#confirm-save input[name="password"]')
    const password = usePasskey ? '' : passwordInput.value
    passwordInput.value = ''
    const payload = this.pendingPayload
    this.busy = true
    this.message = 'Confirming save…'
    try {
      if (JSON.stringify(payload) !== JSON.stringify(this.buildPayload())) throw new Error('Settings changed. Cancel and save again.')
      const { proof } = usePasskey ? await api.authorizePasskey(payload) : await api.authorize(password, payload)
      if (generation !== this.connectionGeneration) return
      const snapshot = await api.save(proof, payload)
      if (generation !== this.connectionGeneration) return
      this.applySnapshot(snapshot)
      this.message = 'Provider settings saved.'
      this.renderRoot.querySelector('#confirm-save').close()
      this.pendingPayload = null
      this.notify('saved', { snapshot: validateProviderSnapshot(snapshot) })
    } catch (error) {
      if (generation !== this.connectionGeneration) return
      this.message = error.message
      this.notify('error', { operation: 'save', message: error.message, status: error.status })
      this.conflict = error.status === 409
      if (error.status === 401 && this.authentication.mode === 'hax') {
        this.renderRoot.querySelector('#confirm-save').close()
        this.pendingPayload = null
        this.authentication = { mode: 'hax', authenticated: false }
        this.notify('authentication-required', {})
      }
    } finally {
      if (generation === this.connectionGeneration) this.busy = false
    }
  }

  cancelSave() {
    if (this.busy) return
    this.renderRoot.querySelector('#confirm-save form').reset()
    this.renderRoot.querySelector('#confirm-save').close()
    this.pendingPayload = null
  }

  discard() {
    this.editingSecrets = {}
    this.settings = structuredClone(this.saved)
    if (!this.settings[this.selected]) this.selected = this.definitions[0].id
    this.message = 'Changes discarded.'
  }

  addProvider(event) {
    event.preventDefault()
    const form = event.currentTarget
    const name = new FormData(form).get('name').trim()
    if (!name) {
      form.elements.namedItem('name').setCustomValidity('Enter a provider name.')
      form.reportValidity()
      return
    }
    const id = `custom-${crypto.randomUUID()}`
    const authType = new FormData(form).get('authType')
    this.definitions = [...this.definitions, customDefinition(id, name, authType)]
    this.settings = { ...this.settings, [id]: { enabled: false, values: {} } }
    this.selected = id
    this.message = ''
    this.renderRoot.querySelector('#add-provider').close()
    form.reset()
  }

  removeProvider() {
    const provider = this.definitions.find(item => item.id === this.selected)
    if (provider.builtin) return
    const remaining = { ...this.settings }
    delete remaining[this.selected]
    this.settings = remaining
    this.selected = 'youtube'
    this.message = `${provider.name} removed from the draft.`
  }

  render() {
    return this.renderContent()
  }

  renderContent() {
    if (this.loading) return html`<section class="shell"><header><h1>API keys & providers</h1><p role="status">Loading settings…</p></header></section>`
    if (this.loadError) return html`<section class="shell"><header><h1>API keys & providers</h1><p role="alert">${this.loadError}</p><button class="action" @click=${this.load}>Retry loading</button></header></section>`
    if (this.authentication.mode === 'hax' && !this.authentication.authenticated) return html`
      <section class="shell"><header>
        <h1>Sign in to HAX</h1>
        <p>Use your HAX administrator account to manage API keys and providers.</p>
        ${typeof this.api?.login === 'function' ? html`<form @submit=${this.signIn}>
          <label class="field"><span>Username</span><input name="username" required autocomplete="username" ?disabled=${this.busy}></label>
          <label class="field"><span>Password</span><input name="password" type="password" required autocomplete="current-password" ?disabled=${this.busy}></label>
          <p role="status">${this.message}</p>
          <button class="action primary" ?disabled=${this.busy}>${this.busy ? 'Signing in…' : 'Sign in'}</button>
        </form>` : html`<p role="status">Sign in through HAX to manage provider settings.</p>`}
      </header></section>`
    const visible = this.definitions.filter(provider => this.settings[provider.id])
    const provider = visible.find(item => item.id === this.selected)
    const setting = this.settings[this.selected]
    return html`
      <section class="shell" aria-label="API key settings">
        <div class="breadcrumb">System settings / API keys</div>
        <header>
          <h1>API keys & providers</h1>
          <p class="muted">Manage the services available to your HAX site.</p>
          ${this.editorUrl ? html`<p class="demo"><a href=${this.editorUrl}>Test saved providers in HAX</a></p>` : ''}
          ${this.authentication.mode === 'hax' ? html`
            <p class="demo">Signed in as ${this.authentication.user}.</p>
            ${typeof this.api?.logout === 'function' ? html`<button class="action" type="button" ?disabled=${this.busy} @click=${this.signOut}>Sign out</button>` : ''}
          ` : this.browserMode ? html`<p class="demo">Bring your own YouTube API key. Settings are stored in this browser tab until it closes. Searches send your key directly to Google. Restrict your key in Google Cloud to the YouTube Data API and this website.</p>` : this.reviewMode ? html`<p class="demo">Public review · Use sample credentials only (for example, sample-youtube-key). Changes stay in this browser tab. Real credentials and HAX account integration are handled by the full backend.</p>` : html`<p class="demo">Local mode · Bring your own API key. Settings belong to this browser session and expire after 30 minutes of inactivity.</p>`}
        </header>
        <form novalidate @submit=${this.save}>
          <fieldset ?disabled=${this.busy}>
          <div class="workspace">
            <nav aria-label="Providers">
              ${visible.map(item => html`
                <button class="provider" type="button" aria-current=${String(item.id === this.selected)} @click=${() => { this.selected = item.id; this.message = '' }}>
                  <span>${item.name}</span><span class="status">${this.settings[item.id].enabled ? 'Enabled' : 'Disabled'}</span>
                </button>
              `)}
              <button class="action add" type="button" @click=${() => this.renderRoot.querySelector('#add-provider').showModal()}>+ Add provider</button>
            </nav>
            <main>
              <p class="type">${provider.builtin ? 'Built-in provider' : 'Custom provider'} · ${provider.authType === 'oauth2' ? 'OAuth 2.0' : 'API key'}</p>
              <h2>${provider.name}</h2>
              ${provider.builtin && providerWebsites[provider.id] ? html`
                <p class="hint"><a href=${providerWebsites[provider.id]} target="_blank" rel="noopener noreferrer">Visit ${provider.name} website (opens in a new tab)</a></p>
              ` : ''}
              <p class="muted">Configure this connection and control its availability.</p>
              ${provider.builtin && providerGuides[provider.id] ? html`
                <aside class="hint" aria-label=${`${provider.name} API key setup`}>
                  <p>Use your own ${provider.name} ${providerGuides[provider.id].credential}. No shared key is included.</p>
                  <details class="key-help">
                    <summary>How to create your ${provider.name} ${providerGuides[provider.id].credential}</summary>
                    <p><a href=${providerGuides[provider.id].portal} target="_blank" rel="noopener noreferrer">Open ${provider.name} developer portal (opens in a new tab)</a></p>
                    <ol>
                      ${providerGuides[provider.id].steps.map(step => html`<li>${step}</li>`)}
                      <li>Paste your credential below, enable ${provider.name}, and save changes.</li>
                    </ol>
                    <p><a href=${providerGuides[provider.id].docs} target="_blank" rel="noopener noreferrer">Official ${provider.name} setup guide</a></p>
                  </details>
                </aside>
              ` : ''}
              <div class="toggle"><input type="checkbox" aria-labelledby="provider-enable-label" .checked=${setting.enabled} @change=${event => this.updateSetting('enabled', event.target.checked)}><span id="provider-enable-label">Enable ${provider.name}</span></div>
              ${repeat(provider.fields, field => `${provider.id}-${field.name}`, field => html`
                ${field.type === 'password' ? html`<div class="key-label">${field.label}${field.required && setting.enabled ? ' *' : ''}${provider.id === 'youtube' && field.name === 'apiKey' && (this.keyError || this.keyValid) ? html`<span class="key-status" role="status"><span class=${`success-dot ${this.keyError ? 'failure-dot' : ''}`} aria-hidden="true"></span>${this.keyError ? 'Failed' : 'Verified'}</span>${this.keyError ? html`<button class="action retry" type="button" ?disabled=${this.busy} @click=${this.save}>Retry</button>` : ''}` : ''}</div>` : ''}
                ${field.type === 'password' && !this.editingSecrets[`${provider.id}-${field.name}`] ? html`
                  <button class="action" type="button" aria-expanded="false" @click=${async () => {
                    this.editingSecrets = { ...this.editingSecrets, [`${provider.id}-${field.name}`]: true }
                    await this.updateComplete
                    this.renderRoot.querySelector(`input[name="${field.name}"]`)?.focus()
                  }}>${setting.configuredSecrets?.includes(field.name) ? 'Change' : 'Add'} ${field.label}</button>
                ` : html`
                <label class="field">
                  <span class=${field.type === 'password' ? 'activity-text' : ''}>${field.label}${field.required && setting.enabled ? ' *' : ''}</span>
                  <input type=${field.type} name=${field.name} .value=${setting.values[field.name] || ''} ?required=${field.required && setting.enabled && !setting.configuredSecrets?.includes(field.name)} aria-invalid=${String(!!(this.keyError && provider.id === 'youtube' && field.name === 'apiKey'))} aria-describedby=${`${provider.id}-${field.name}-status${this.keyError && provider.id === 'youtube' && field.name === 'apiKey' ? ' youtube-key-error' : ''}`} autocomplete="off" spellcheck="false" @input=${event => this.updateSetting(field.name, event.target.value)}>
                </label>
                ${this.keyError && provider.id === 'youtube' && field.name === 'apiKey' ? html`<span id="youtube-key-error" class="activity-text">${this.keyError}</span>` : ''}
                ${field.type === 'password' ? html`
                  <button class="action" type="button" aria-expanded="true" @click=${async () => {
                    this.editingSecrets = { ...this.editingSecrets, [`${provider.id}-${field.name}`]: false }
                    await this.updateComplete
                    const text = `${setting.configuredSecrets?.includes(field.name) ? 'Change' : 'Add'} ${field.label}`
                    ;[...this.renderRoot.querySelectorAll('button')].find(button => button.textContent.trim() === text)?.focus()
                  }}>Hide ${field.label}</button>
                ` : ''}
                `}
                <p class="hint" id=${`${provider.id}-${field.name}-status`}>${setting.configuredSecrets?.includes(field.name) ? (setting.values[field.name] ? 'Replacement entered. Save changes to update the saved credential.' : `Saved ${field.label}. Leave unchanged to keep it, or enter a replacement.`) : field.type === 'password' ? 'Enter your own credential. Its characters are hidden as you type.' : ''}</p>
                ${setting.configuredSecrets?.includes(field.name) ? html`<button class="action" type="button" @click=${() => {
                  const configuredSecrets = setting.configuredSecrets.filter(name => name !== field.name)
                  this.settings = { ...this.settings, [provider.id]: { ...setting, configuredSecrets, values: { ...setting.values, [field.name]: '' } } }
                  this.message = 'Credential will be cleared when you save.'
                }}>Clear ${field.label}</button>` : ''}
              `)}
              <p class="hint">${provider.builtin ? 'Built-in provider definitions are fixed. Update credentials or disable the provider.' : 'Custom connections support multiple credentials and connection settings.'}</p>
              ${provider.authType === 'oauth2' ? html`<p class="hint">OAuth configuration preview. Account authorization and token exchange require a server connection.</p>` : ''}
              ${!provider.builtin ? html`<button class="action remove" type="button" @click=${this.removeProvider}>Remove provider</button>` : ''}
            </main>
          </div>
          <footer>
            <p role="status">${this.message || (this.dirty ? 'Unsaved changes' : 'All changes saved')}</p>
            <div class="actions">
              <button class="action" type="button" ?disabled=${!this.dirty} @click=${this.discard}>Discard</button>
              <button class="action primary" type="submit" ?disabled=${!this.dirty}>Save changes</button>
            </div>
          </footer>
          </fieldset>
        </form>
        ${this.conflict ? html`<p class="hint">Reload replaces your current draft. <button class="action" @click=${this.load}>Reload saved settings</button></p>` : ''}
        <dialog id="confirm-save" aria-labelledby="confirm-title" @cancel=${event => { event.preventDefault(); this.cancelSave() }}>
          ${this.browserMode ? html`
            <section class="passkey-confirmation">
              <h3>Confirm with a passkey</h3>
              <p class="hint">Use your device’s fingerprint, face, PIN, or security key to confirm these changes.</p>
              <details @toggle=${event => { this.passkeySetupOpen = event.currentTarget.open }}>
                <summary>Create an account, sign in, or manage passkeys</summary>
                ${this.passkeySetupOpen ? html`<haxcms-passkey-demo title="Passkey account"></haxcms-passkey-demo>` : ''}
              </details>
              <button class="action primary" type="button" ?disabled=${this.busy} @click=${event => this.confirmSave(event, true)}>Confirm with a passkey & save</button>
              <p class="hint">Passkey accounts are separate from HAX accounts. Provider settings remain in this browser tab.</p>
              <hr>
            </section>
          ` : ''}
          <form @submit=${this.confirmSave}>
            <h2 id="confirm-title">Confirm save</h2>
            <p>${this.authentication.mode === 'hax' ? 'Enter your HAX account password to authorize these changes.' : 'Enter the demo password to authorize these changes.'}</p>
            ${this.authentication.mode === 'demo' ? html`<p class="hint">Demo password is <code>demo-password</code>.</p>` : ''}
            <label class="field"><span>${this.authentication.mode === 'hax' ? 'HAX password' : 'Demo password'}</span><input name="password" type="password" required autocomplete="off" ?disabled=${this.busy}></label>
            <p role="status">${this.message}</p>
            <div class="actions">
              <button class="action" type="button" ?disabled=${this.busy} @click=${this.cancelSave}>Cancel</button>
              <button class="action primary" type="submit" ?disabled=${this.busy}>${this.busy ? 'Saving…' : 'Confirm & save'}</button>
            </div>
          </form>
        </dialog>
        <dialog id="add-provider" aria-labelledby="add-title">
          <form @submit=${this.addProvider}>
            <h2 id="add-title">Add provider</h2>
            <label class="field"><span>Provider name</span><input name="name" required maxlength="80" @input=${event => event.target.setCustomValidity('')}></label>
            <label class="field"><span>Authentication</span><select name="authType"><option value="apiKey">API key</option><option value="oauth2">OAuth 2.0</option></select></label>
            <div class="actions">
              <button class="action" type="button" @click=${() => this.renderRoot.querySelector('#add-provider').close()}>Cancel</button>
              <button class="action primary" type="submit">Add provider</button>
            </div>
          </form>
        </dialog>
      </section>
    `
  }
}

customElements.define('hax-api-key-settings', HaxApiKeySettings)
