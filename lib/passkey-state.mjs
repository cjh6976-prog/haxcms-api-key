import { randomBytes } from 'node:crypto'

// Postgres holds this document under a row lock for the entire API request.
// Challenges, counters, session rotation and rate limits commit together.
export function createPasskeyStateDocument(data, now = Date.now) {
  data.accounts ||= {}
  data.rates ||= {}
  for (const [key, entry] of Object.entries(data.rates)) if (entry.until <= now()) delete data.rates[key]
  const createState = id => {
    const record = () => data.accounts[id] ||= { passkeys: [], generation: '0', sessions: {}, challenges: {}, signins: {} }
    const entry = record()
    for (const [key, value] of Object.entries(entry.sessions)) if (value.expiresAt <= now()) delete entry.sessions[key]
    for (const collection of [entry.challenges, entry.signins]) for (const [key, value] of Object.entries(collection)) if (value.expiresAt <= now()) delete collection[key]
    const active = token => entry.sessions[token]?.expiresAt > now() && entry.sessions[token].generation === entry.generation
    const rotate = (token, replacement, lifetime) => {
      entry.generation = String(Number(entry.generation) + 1)
      entry.sessions = { [replacement]: { expiresAt: now() + lifetime, generation: entry.generation } }
      entry.challenges = {}
    }
    const proofMatches = proof => !proof || entry.passkeys.some(p => p.credentialId === proof.credentialId && p.counter === proof.counter)
    const applyProof = proof => { if (proof) entry.passkeys.find(p => p.credentialId === proof.credentialId).counter = proof.nextCounter }
    return {
      password: () => entry.password,
      createAccount(password) {
        if (entry.password) return false
        entry.password = password
        entry.userHandle = randomBytes(32).toString('base64url')
        return true
      },
      account: () => ({ userHandle: entry.userHandle, passkeys: structuredClone(entry.passkeys) }),
      generation: () => entry.generation,
      recoveryEmail: () => entry.recoveryEmail,
      setRecoveryEmail(token, email) {
        if (!active(token)) return 'expired'
        if (entry.recoveryEmail) return 'exists'
        entry.recoveryEmail = email
        return 'saved'
      },
      saveSignInChallenge: (id, value) => { entry.signins[id] = value },
      consumeSignInChallenge(id) { const value = entry.signins[id]; delete entry.signins[id]; return value },
      updateCounter(credential, counter) {
        const key = entry.passkeys.find(p => p.credentialId === credential.credentialId && p.counter === credential.counter)
        if (!key) return false
        key.counter = counter
        return true
      },
      hasSession: active,
      createSession(token, lifetime, generation) {
        if (entry.generation !== generation) return false
        entry.sessions[token] = { expiresAt: now() + lifetime, generation }
        return true
      },
      deleteSession(token) {
        delete entry.sessions[token]
        for (const key of Object.keys(entry.challenges)) if (key.startsWith(token + ':')) delete entry.challenges[key]
      },
      saveChallenge(token, kind, value) {
        if (!active(token)) return false
        entry.challenges[token + ':' + kind] = value
        return true
      },
      consumeChallenge(token, kind) {
        if (!active(token)) return undefined
        const key = token + ':' + kind
        const value = entry.challenges[key]
        delete entry.challenges[key]
        return value
      },
      addPasskey(token, credential, proof, replacement, lifetime) {
        if (!active(token)) return 'expired'
        if (!proofMatches(proof)) return 'changed'
        if (Object.values(data.accounts).some(a => a.passkeys.some(p => p.credentialId === credential.credentialId))) return 'duplicate'
        applyProof(proof)
        entry.passkeys.push(credential)
        rotate(token, replacement, lifetime)
        return 'saved'
      },
      renamePasskey(token, id, name) {
        if (!active(token)) return 'expired'
        const key = entry.passkeys.find(p => p.credentialId === id)
        if (!key) return 'missing'
        key.name = name
        return 'renamed'
      },
      removePasskey(token, id, proof, replacement, lifetime) {
        if (!active(token)) return 'expired'
        if (!proofMatches(proof)) return 'changed'
        if (!entry.passkeys.some(p => p.credentialId === id)) return 'missing'
        applyProof(proof)
        entry.passkeys = entry.passkeys.filter(p => p.credentialId !== id)
        rotate(token, replacement, lifetime)
        return 'removed'
      },
    }
  }
  const limitAttempt = (key, limit, lifetime) => {
    const entry = data.rates[key] ||= { count: 0, until: now() + lifetime }
    return ++entry.count > limit ? entry.until - now() : 0
  }
  return { createState, limitAttempt }
}
