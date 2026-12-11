import { randomBytes } from "node:crypto";

// Every session is valid only in the account generation in which it was issued.
const activeSession = `
  local generation = redis.call('GET', KEYS[2]) or '0'
  if redis.call('GET', KEYS[1]) ~= generation then return -1 end
`;
const createSessionAtGeneration = `
  local generation = redis.call('GET', KEYS[2]) or '0'
  if generation ~= ARGV[1] then return 0 end
  redis.call('PSETEX', KEYS[1], ARGV[2], generation)
  return 1
`;
const saveRecoveryEmail = activeSession + `
  if redis.call('SET', KEYS[3], ARGV[1], 'NX') then return 1 end
  return 0
`;
const saveChallengeWithSession = activeSession + `
  redis.call('PSETEX', KEYS[3], ARGV[1], ARGV[2])
  return 1
`;
const consumeChallengeWithSession = activeSession + `
  return redis.call('GETDEL', KEYS[3])
`;
const verifyCounter = `
  local proofId = ARGV[4]
  local verified
  if proofId ~= '' then
    local stored = redis.call('HGET', KEYS[3], proofId)
    if not stored then return -2 end
    verified = cjson.decode(stored)
    if verified.counter ~= tonumber(ARGV[5]) then return -2 end
  end
`;
const saveCounter = `
  if verified and proofId ~= ARGV[1] and verified.counter ~= tonumber(ARGV[6]) then
    verified.counter = tonumber(ARGV[6])
    redis.call('HSET', KEYS[3], proofId, cjson.encode(verified))
  end
`;
const rotateSession = saveCounter + `
  local nextGeneration = redis.call('INCR', KEYS[2])
  redis.call('PSETEX', KEYS[4], ARGV[3], tostring(nextGeneration))
  redis.call('DEL', KEYS[1])
  return 1
`;
const saveCredentialWithSession = activeSession + verifyCounter + `
  if redis.call('HSETNX', KEYS[3], ARGV[1], ARGV[2]) == 0 then return 0 end
` + rotateSession;
const renameCredentialWithSession = activeSession + `
  local stored = redis.call('HGET', KEYS[3], ARGV[1])
  if not stored then return 0 end
  local credential = cjson.decode(stored)
  credential.name = ARGV[2]
  redis.call('HSET', KEYS[3], ARGV[1], cjson.encode(credential))
  return 1
`;
const removeCredentialWithSession = activeSession + verifyCounter + `
  if redis.call('HDEL', KEYS[3], ARGV[1]) == 0 then return 0 end
` + rotateSession;
const countAttempt = `
  local attempts = redis.call('INCR', KEYS[1])
  if attempts == 1 then redis.call('PEXPIRE', KEYS[1], ARGV[1]) end
  if attempts <= tonumber(ARGV[2]) then return 0 end
  return redis.call('PTTL', KEYS[1])
`;
const updateCredentialCounter = `
  local stored = redis.call('HGET', KEYS[1], ARGV[1])
  if not stored then return 0 end
  local credential = cjson.decode(stored)
  if credential.counter ~= tonumber(ARGV[2]) then return 0 end
  local nextCounter = tonumber(ARGV[3])
  if credential.counter ~= nextCounter then
    credential.counter = nextCounter
    redis.call('HSET', KEYS[1], ARGV[1], cjson.encode(credential))
  end
  return 1
`;

export function createRedisRateLimiter({ url, token, hostname, fetchImpl }) {
  const redis = createRedisClient(url, token, fetchImpl);
  return (key, limit, lifetime) => redis("EVAL", countAttempt, 1,
    `haxcms-passkey:v1:${hostname}:rate:${key}`, lifetime, limit);
}

function createRedisClient(url, token, fetchImpl) {
  return async (...command) => {
    const response = await fetchImpl(url, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify(command),
      signal: AbortSignal.timeout(5000),
    });
    if (!response.ok) throw new Error(`Passkey store returned HTTP ${response.status}.`);
    const data = await response.json();
    if (data.error || !Object.hasOwn(data, "result")) throw new Error("Passkey store command failed.");
    return data.result;
  };
}

/** Keep accounts and credentials scoped to the demo hostname. */
export function createRedisPasskeyState({ url, token, hostname, accountId, fetchImpl = globalThis.fetch }) {
  const prefix = `haxcms-passkey:v1:${hostname}:${accountId}`;
  const passwordKey = prefix + ":password";
  const recoveryEmailKey = prefix + ":recovery-email";
  const userHandleKey = prefix + ":user-handle";
  const credentialsKey = prefix + ":passkeys";
  const generationKey = prefix + ":session-generation";
  const sessionKey = digest => prefix + ":session-digest:" + digest;
  const challengeKey = (digest, kind) => prefix + ":" + kind + ":" + digest;
  const signInKey = digest => prefix + ":sign-in:" + digest;
  const redis = createRedisClient(url, token, fetchImpl);
  const sessionCommand = (script, digest, keys = [], ...args) =>
    redis("EVAL", script, 2 + keys.length, sessionKey(digest), generationKey, ...keys, ...args);

  const proofArgs = proof => proof ? [proof.credentialId, proof.counter, proof.nextCounter] : ["", 0, 0];

  async function getUserHandle() {
    const stored = await redis("GET", userHandleKey);
    if (stored) return stored;
    const candidate = randomBytes(32).toString("base64url");
    const created = await redis("SET", userHandleKey, candidate, "NX");
    return created === "OK" ? candidate : redis("GET", userHandleKey);
  }

  return {
    async password() {
      const stored = await redis("GET", passwordKey);
      return stored ? JSON.parse(stored) : undefined;
    },
    async createAccount(password) {
      return (await redis("SET", passwordKey, JSON.stringify(password), "NX")) === "OK";
    },
    recoveryEmail: () => redis("GET", recoveryEmailKey),
    async setRecoveryEmail(digest, email) {
      const saved = await sessionCommand(saveRecoveryEmail, digest, [recoveryEmailKey], email);
      if (saved === -1) return "expired";
      return saved === 1 ? "saved" : "exists";
    },
    async account({ createHandle = true } = {}) {
      const [userHandle, values] = await Promise.all([
        createHandle ? getUserHandle() : redis("GET", userHandleKey), redis("HVALS", credentialsKey),
      ]);
      const passkeys = values.map(value => {
        const credential = JSON.parse(value);
        // Redis Lua's JSON encoder represents an empty transports array as an object.
        if (!Array.isArray(credential.transports)) credential.transports = [];
        return credential;
      });
      return { userHandle, passkeys };
    },
    saveSignInChallenge: (id, challenge, lifetime) =>
      redis("SET", signInKey(id), JSON.stringify(challenge), "PX", lifetime),
    async consumeSignInChallenge(id) {
      const value = await redis("GETDEL", signInKey(id));
      return value ? JSON.parse(value) : undefined;
    },
    async updateCounter(credential, counter) {
      const updated = await redis("EVAL", updateCredentialCounter, 1, credentialsKey,
        credential.credentialId, credential.counter, counter);
      return updated === 1;
    },
    generation: async () => (await redis("GET", generationKey)) || "0",
    hasSession: async digest => (await sessionCommand(activeSession + "return 1", digest)) === 1,
    createSession: async (digest, lifetime, generation) =>
      (await sessionCommand(createSessionAtGeneration, digest, [], generation, lifetime)) === 1,
    async deleteSession(digest) {
      await redis("DEL", sessionKey(digest),
        ...["registration", "verification", "recovery-email", "recover-passkey"].map(kind => challengeKey(digest, kind)));
    },
    async saveChallenge(digest, kind, challenge, lifetime) {
      return (await sessionCommand(saveChallengeWithSession, digest, [challengeKey(digest, kind)],
        lifetime, JSON.stringify(challenge))) === 1;
    },
    async consumeChallenge(digest, kind) {
      const value = await sessionCommand(consumeChallengeWithSession, digest, [challengeKey(digest, kind)]);
      return typeof value === "string" ? JSON.parse(value) : undefined;
    },
    async addPasskey(digest, passkey, proof, replacement, lifetime) {
      const saved = await sessionCommand(saveCredentialWithSession, digest, [credentialsKey, sessionKey(replacement)],
        passkey.credentialId, JSON.stringify(passkey), lifetime, ...proofArgs(proof));
      if (saved === -1) return "expired";
      if (saved === -2) return "changed";
      return saved === 1 ? "saved" : "duplicate";
    },
    async renamePasskey(digest, credentialId, name) {
      const renamed = await sessionCommand(renameCredentialWithSession, digest, [credentialsKey], credentialId, name);
      if (renamed === -1) return "expired";
      return renamed === 1 ? "renamed" : "missing";
    },
    async removePasskey(digest, credentialId, proof, replacement, lifetime) {
      const removed = await sessionCommand(removeCredentialWithSession, digest, [credentialsKey, sessionKey(replacement)],
        credentialId, "", lifetime, ...proofArgs(proof));
      if (removed === -1) return "expired";
      if (removed === -2) return "changed";
      return removed === 1 ? "removed" : "missing";
    },
  };
}

