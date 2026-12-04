import { connectYouTubeSearch } from './editor-search.js'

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
  const response = await fetch('/mock-api?route=app-store', { credentials: 'same-origin', cache: 'no-store', signal: AbortSignal.timeout(10000) })
  const appStore = await response.json()
  if (!response.ok) throw new Error(appStore.error?.message || 'Could not load saved providers.')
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
  connectYouTubeSearch(HAXStore, message => { status.textContent = message })
  HAXStore.editMode = true
  status.textContent = appStore.apps.length ? 'YouTube is available from your saved settings.' : 'YouTube is disabled. Enable it and save a key in Provider settings, then reload this page.'
} catch (error) {
  status.textContent = error.name === 'TimeoutError' ? 'Loading saved providers timed out. Check that vercel dev is running, then reload this page.' : error.message
}
