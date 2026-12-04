import { providerClient } from './provider-client.js'

// Connect this demo's HAX search instance to the broker client, which surfaces
// HTTP errors that HAX's generic search loader otherwise turns into empty results.
export function connectYouTubeSearch(store, report, client = providerClient) {
  const search = store.appSearch
  const original = search.loadAppData.bind(search)
  let latestRequest = 0
  let pending
  search.loadAppData = function () {
    if (this.requestParams.route !== 'youtube-search') {
      ++latestRequest
      pending = undefined
      return original()
    }
    const { q = '', pageToken = '' } = this.requestParams
    const key = JSON.stringify([q, pageToken])
    // HAX's command and reactive auto-loader can request the same query
    // together. Both callers need the results, especially the command UI.
    if (pending?.key === key) return pending.promise
    const request = ++latestRequest
    const promise = load.call(this, request, q, pageToken)
    pending = { key, promise }
    return promise
  }
  async function load(request, q, pageToken) {
    this.loading = true
    report('Searching YouTube…')
    try {
      const data = await client.searchYouTube(q, pageToken)
      if (request !== latestRequest || this.requestParams.route !== 'youtube-search') return []
      const results = this._requestDataChanged(data)
      report(results.length ? `${results.length} video result${results.length === 1 ? '' : 's'} returned by YouTube.` : 'No YouTube videos matched this search.')
      return results
    } catch (error) {
      if (request !== latestRequest || this.requestParams.route !== 'youtube-search') return []
      this._requestDataChanged({ items: [] })
      report(error.message)
      store.toast(error.message, 6000)
      return []
    } finally {
      if (request === latestRequest) {
        this.loading = false
        pending = undefined
      }
    }
  }
}
