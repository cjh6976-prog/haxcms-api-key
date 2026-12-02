export function buildAppStore(snapshot, origin) {
  const youtube = snapshot.settings.youtube
  const apps = []
  if (youtube?.enabled && youtube.configuredSecrets.includes('apiKey')) {
    const url = new URL(origin)
    apps.push({
      details: {
        title: 'YouTube', icon: 'mdi-action:youtube-play', color: 'red',
        author: 'Google, YouTube LLC', description: 'Search YouTube videos.',
        status: 'available', tags: ['video'],
        tos: [{ title: 'YouTube Terms of Service', link: 'https://www.youtube.com/t/terms' }, { title: 'Google Privacy Policy', link: 'https://policies.google.com/privacy' }],
      },
      connection: {
        protocol: url.protocol.slice(0, -1), url: url.host,
        data: { route: 'youtube-search' },
        operations: {
          browse: {
            method: 'GET', endPoint: 'mock-api',
            search: { q: { title: 'Search', type: 'string' } },
            data: {},
            pagination: { style: 'page', props: { previous: 'prevPageToken', next: 'nextPageToken', total_items: 'pageInfo.totalResults' } },
            resultMap: {
              defaultGizmoType: 'video', items: 'items',
              preview: { title: 'snippet.title', details: 'snippet.description', image: 'snippet.thumbnails.default.url', id: 'id.videoId' },
              gizmo: { title: 'snippet.title', description: 'snippet.description', id: 'id.videoId', _url_source: 'https://www.youtube.com/watch?v=<%= id %>', caption: 'snippet.description', citation: 'snippet.channelTitle' },
            },
          },
        },
      },
    })
  }
  return {
    status: 200, revision: snapshot.revision, apps, stax: [],
    autoloader: { 'video-player': '@haxtheweb/video-player/video-player.js' },
  }
}

export async function searchYouTube(key, params, fetchImpl = fetch) {
  const query = (params.get('q') || '').trim()
  const pageToken = params.get('pageToken') || ''
  if (query.length > 200 || pageToken.length > 512 || (pageToken && !/^[\w-]+$/.test(pageToken))) {
    throw Object.assign(new Error('Use a search up to 200 characters and a valid page token.'), { status: 422 })
  }
  if (!query) return { items: [], pageInfo: { totalResults: 0 } }
  if (key.startsWith('sample-')) throw Object.assign(new Error('Replace the sample YouTube key with a valid key before searching.'), { status: 422 })
  const url = new URL('https://www.googleapis.com/youtube/v3/search')
  url.search = new URLSearchParams({ key, q: query, part: 'snippet', type: 'video', maxResults: '20', videoEmbeddable: 'true', ...(pageToken ? { pageToken } : {}) }).toString()
  let response
  try { response = await fetchImpl(url, { redirect: 'error', signal: AbortSignal.timeout(10000) }) }
  catch { throw Object.assign(new Error('YouTube could not be reached. Try again later.'), { status: 502 }) }
  if (!response.ok) {
    const limited = response.status === 429
    throw Object.assign(new Error(limited ? 'YouTube limited these requests. Try again later.' : 'YouTube rejected the request. Check the API key, API access, and quota.'), { status: limited ? 429 : 502 })
  }
  try {
    const result = await response.json()
    if (!Array.isArray(result.items)) throw new Error('Invalid items')
    // Forward only the result fields used by HAX, never upstream error details.
    const items = result.items.filter(item => /^[\w-]{11}$/.test(item.id?.videoId)).map(item => ({
      id: { videoId: item.id.videoId },
      snippet: {
        title: String(item.snippet?.title || ''), description: String(item.snippet?.description || ''),
        channelTitle: String(item.snippet?.channelTitle || ''),
        thumbnails: { default: { url: `https://i.ytimg.com/vi/${item.id.videoId}/default.jpg` } },
      },
    }))
    return { items, pageInfo: { totalResults: Number(result.pageInfo?.totalResults) || 0 },
      ...(typeof result.nextPageToken === 'string' ? { nextPageToken: result.nextPageToken } : {}),
      ...(typeof result.prevPageToken === 'string' ? { prevPageToken: result.prevPageToken } : {}),
    }
  } catch { throw Object.assign(new Error('YouTube returned an invalid search response.'), { status: 502 }) }
}
