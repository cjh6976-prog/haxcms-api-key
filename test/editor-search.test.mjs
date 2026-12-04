import test from 'node:test'
import assert from 'node:assert/strict'
import { connectYouTubeSearch } from '../lib/editor-search.js'

function fixture(client) {
  const messages = [], toasts = []
  const search = {
    requestParams: { route: 'youtube-search', q: 'HAX' }, loading: false,
    loadAppData: async () => ['other-provider'],
    _requestDataChanged(data) { this.media = data.items; return data.items },
  }
  connectYouTubeSearch({ appSearch: search, toast: message => toasts.push(message) }, message => messages.push(message), client)
  return { search, messages, toasts }
}

test('successful editor search uses the broker and preserves HAX result mapping', async () => {
  const { search, messages } = fixture({ searchYouTube: async q => { assert.equal(q, 'HAX'); return { items: [{ title: 'Video' }] } } })
  assert.equal((await search.loadAppData()).length, 1)
  assert.equal(search.loading, false)
  assert.equal(messages.at(-1), '1 video result returned by YouTube.')
})

test('editor search shows broker errors and clears loading and stale results', async () => {
  const { search, messages, toasts } = fixture({ searchYouTube: async () => { throw new Error('Replace the sample key.') } })
  assert.deepEqual(await search.loadAppData(), [])
  assert.equal(search.loading, false)
  assert.deepEqual(search.media, [])
  assert.equal(messages.at(-1), 'Replace the sample key.')
  assert.deepEqual(toasts, ['Replace the sample key.'])
})

test('late editor responses cannot replace a newer search and other providers keep their loader', async () => {
  let resolveFirst
  const { search } = fixture({ searchYouTube: q => q === 'HAX' ? new Promise(resolve => { resolveFirst = resolve }) : Promise.resolve({ items: [{ title: 'New result' }] }) })
  const first = search.loadAppData()
  search.requestParams.q = 'new'
  await search.loadAppData()
  resolveFirst({ items: [{ title: 'Old result' }] })
  assert.deepEqual(await first, [])
  assert.equal(search.media[0].title, 'New result')
  search.requestParams.route = 'other'
  assert.deepEqual(await search.loadAppData(), ['other-provider'])
})
