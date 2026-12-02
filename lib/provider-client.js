async function request(route, method = 'GET', body) {
  const response = await fetch(`/mock-api?route=${route}`, {
    method,
    credentials: 'same-origin',
    cache: 'no-store',
    headers: { 'Content-Type': 'application/json', 'X-Hax-Demo': '1' },
    ...(body ? { body: JSON.stringify(body) } : {}),
  })
  let data
  try { data = await response.json() }
  catch { throw new Error('The provider API is unavailable. Start npm start or vercel dev and retry.') }
  if (!response.ok) throw Object.assign(new Error(data.error?.message || 'Provider request failed.'), { status: response.status })
  return data
}

export const providerClient = {
  authentication: () => request('authentication'),
  login: (username, password) => request('login', 'POST', { username, password }),
  logout: () => request('logout', 'POST', {}),
  read: () => request('providers'),
  authorize: (password, payload) => request('authorize', 'POST', { password, payload }),
  save: (proof, payload) => request('providers', 'PUT', { proof, payload }),
}
