import '../hax-api-key-settings.js'
import { localProviderClient } from './provider-client.js'

const settings = document.querySelector('hax-api-key-settings')
settings.api = localProviderClient
settings.editorUrl = '/editor.html'
