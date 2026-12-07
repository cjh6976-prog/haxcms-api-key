import { connectYouTubeSearch } from './editor-search.js'
// These form controls are otherwise imported through computed node_modules
// URLs, which are unavailable on a static Vercel build.
import '@haxtheweb/a11y-collapse/lib/a11y-collapse-group.js'
import '@haxtheweb/a11y-collapse/a11y-collapse.js'
import '@haxtheweb/simple-fields/lib/simple-fields-tabs.js'
import '@haxtheweb/simple-fields/lib/simple-fields-tab.js'
import '@haxtheweb/simple-fields/lib/simple-fields-combo.js'
import '@haxtheweb/simple-fields/lib/simple-fields-upload.js'
import '@haxtheweb/simple-colors/lib/simple-colors-picker.js'
import '@haxtheweb/video-player/video-player.js'
import { buildAppStore } from './provider-app-store.js'

const status = document.querySelector('#status')
document.querySelector('#refresh').addEventListener('click', () => location.reload())

async function withTimeout(operation, milliseconds, message) {
  let timer
  try {
    return await Promise.race([
      operation,
      new Promise((resolve, reject) => { timer = setTimeout(() => reject(new Error(message)), milliseconds) }),
    ])
  } finally { clearTimeout(timer) }
}

async function waitForAppStore(store) {
  const deadline = Date.now() + 30000
  while (!store.appStoreLoaded) {
    if (Date.now() >= deadline) throw new Error('HAX provider initialization timed out. Reload this page to try again.')
    await new Promise(resolve => setTimeout(resolve, 25))
  }
}

try {
  const review = typeof __HAX_REVIEW__ !== 'undefined' && __HAX_REVIEW__
  let appStore, reviewApi
  if (review) {
    const { reviewClient } = await import('./review-client.js')
    reviewApi = reviewClient
    appStore = buildAppStore(await reviewApi.read(), location.origin)
    document.querySelector('header p:not(#status)').textContent = 'Public review: searches return a sample video to demonstrate insertion. Use the full backend for live searches with your own API key.'
  } else {
    const response = await fetch('/mock-api?route=app-store', { credentials: 'same-origin', cache: 'no-store', signal: AbortSignal.timeout(10000) })
    appStore = await response.json()
    if (!response.ok) throw new Error(appStore.error?.message || 'Could not load saved providers.')
  }
  // The editor and broker share this origin, including behind Vercel's local proxy.
  for (const app of appStore.apps) {
    app.connection.protocol = location.protocol.slice(0, -1)
    app.connection.url = location.host
  }
  globalThis.WCGlobalBasePath = new URL('../node_modules/', import.meta.url).href
  status.textContent = 'Loading the HAX editor. The first load may take a little longer…'
  await withTimeout(import('@haxtheweb/h-a-x/h-a-x.js'), 60000, 'HAX editor loading timed out. Reload this page. If it continues, restart vercel dev.')
  const { HAXStore } = await import('@haxtheweb/hax-body/lib/hax-store.js')
  const editor = document.createElement('h-a-x')
  editor.setAttribute('app-store', JSON.stringify(appStore))
  editor.innerHTML = '<p>Insert a video here using HAX media search.</p>'
  document.querySelector('#editor').appendChild(editor)
  if (HAXStore.ready) {
    HAXStore.appStore = appStore
  }
  // HAX's loaded event fires before its dynamic imports finish. Entering edit
  // mode during that event starts a second App Store load and duplicates apps.
  status.textContent = 'Starting HAX and registering saved providers…'
  await waitForAppStore(HAXStore)
  connectYouTubeSearch(HAXStore, message => { status.textContent = message }, reviewApi)
  HAXStore.editMode = true
  const panelButton = document.querySelector('#toggle-panel')
  const previewButton = document.querySelector('#toggle-preview')
  function updateControls() {
    const preview = !HAXStore.editMode
    const tray = HAXStore.haxTray
    const panel = tray.shadowRoot.querySelector(tray.collapsed ? '#menubar' : '.wrapper')
    const space = preview ? 0 : Math.ceil(panel.getBoundingClientRect().width) + 16
    const right = tray.getAttribute('element-align') === 'right'
    document.body.style.setProperty('--editor-left-space', `${right ? 0 : space}px`)
    document.body.style.setProperty('--editor-right-space', `${right ? space : 0}px`)
    document.body.classList.toggle('preview', preview)
    previewButton.textContent = preview ? 'Return to editing' : 'Preview video'
    previewButton.setAttribute('aria-pressed', String(preview))
    panelButton.disabled = preview
    panelButton.textContent = HAXStore.haxTray.collapsed ? 'Show editing panel' : 'Hide editing panel'
    panelButton.setAttribute('aria-expanded', String(!HAXStore.haxTray.collapsed))
  }
  panelButton.addEventListener('click', () => {
    HAXStore.haxTray.collapsed = !HAXStore.haxTray.collapsed
    updateControls()
  })
  previewButton.addEventListener('click', () => {
    HAXStore.haxTray.collapsed = true
    HAXStore.editMode = !HAXStore.editMode
    updateControls()
  })
  // Selection and HAX's own controls can also change the tray state.
  new MutationObserver(updateControls).observe(HAXStore.haxTray, { attributes: true, attributeFilter: ['collapsed', 'edit-mode', 'element-align'] })
  const trayResize = new ResizeObserver(updateControls)
  for (const part of ['.wrapper', '#menubar', '.detail']) {
    trayResize.observe(HAXStore.haxTray.shadowRoot.querySelector(part))
  }
  previewButton.disabled = false
  updateControls()
  status.textContent = appStore.apps.length ? 'YouTube is available from your saved settings.' : 'YouTube is disabled. Enable it and save a key in Provider settings, then reload this page.'
} catch (error) {
  status.textContent = error.name === 'TimeoutError' ? 'Loading saved providers timed out. Check that vercel dev is running, then reload this page.' : error.message
}
