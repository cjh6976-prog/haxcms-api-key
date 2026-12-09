import '../hax-api-key-settings.js'
import { browserClient } from './browser-client.js'

const settings = document.querySelector('hax-api-key-settings')
settings.browserMode = true
settings.api = browserClient
settings.editorUrl = '/editor.html'
