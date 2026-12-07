import '../hax-api-key-settings.js'
import { reviewClient } from './review-client.js'

const settings = document.querySelector('hax-api-key-settings')
settings.reviewMode = true
settings.api = reviewClient
settings.editorUrl = '/editor.html'
