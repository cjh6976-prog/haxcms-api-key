import assert from "node:assert/strict";
import { createHash, generateKeyPairSync, randomBytes, scryptSync, sign } from "node:crypto";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Readable } from "node:stream";
import { test } from "node:test";
import { isoCBOR } from "@simplewebauthn/server/helpers";
import { createPasskeyApi } from "../server/passkey-api.mjs";
import { createVercelPasskeyHandler } from "../server/vercel-passkey-handler.mjs";
import { createPasskeyStateDocument } from '../../../lib/passkey-state.mjs';

// Integration additions: exercise settings confirmation against our shared-state adapter.
test('settings passkey proof is payload-bound, session-bound, single-use and expires', async () => {
  let time = Date.now();
  const shared = createPasskeyStateDocument({}, () => time);
  const api = createPasskeyApi({ ...shared, now: () => time, origin: 'http://localhost:8000', rpID: 'localhost' });
  const post = (path, cookie, body) => call(api, '/demo-api' + path, { method: 'POST', cookie, body });
  const signup = await post('/signup', undefined, { username: 'settings-test', password: 'settings-test-password' });
  const keys = generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const options = await post('/passkeys/options', signup.cookie, { password: 'settings-test-password' });
  const credential = registrationResponse(options.body, 'http://localhost:8000', keys);
  const enrollment = await post('/passkeys', signup.cookie, credential);
  assert.equal(enrollment.status, 201);
  const cookie = enrollment.cookie;
  const payloadHash = 'a'.repeat(64);
  const issue = () => post('/settings/options', cookie, { payloadHash });
  const prove = (pending, counter = 1) => assertion(pending.body, credential.id, options.body.user.id, keys.privateKey, 'http://localhost:8000', counter);
  const first = await issue();
  const proof = prove(first);
  assert.equal((await post('/settings/verify', cookie, { payloadHash, assertion: proof })).body.verified, true);
  assert.equal((await post('/settings/verify', cookie, { payloadHash, assertion: proof })).status, 403);
  const wrong = await issue();
  assert.equal((await post('/settings/verify', cookie, { payloadHash: 'b'.repeat(64), assertion: prove(wrong, 2) })).status, 403);
  const stale = await issue();
  time += 120001;
  assert.equal((await post('/settings/verify', cookie, { payloadHash, assertion: prove(stale, 2) })).status, 403);
  assert.equal((await post('/settings/verify', signup.cookie, { payloadHash, assertion: proof })).status, 401);
});

const origin = "http://localhost:8000";
const credentials = { username: "casey", password: "casey-example-password" };

async function call(api, path, { method = "GET", cookie, attempt, body, requestOrigin = origin, host = "localhost:8000", port = 8000 } = {}) {
  const headers = new Headers();
  let issuedCookie;
  let issuedAttempt;
  const req = Readable.from(body ? [Buffer.from(JSON.stringify(body))] : []);
  req.socket = { localPort: port };
  const context = {
    path,
    query: {},
    method,
    protocol: "http",
    host,
    req,
    cookies: {
      get: name => name === "haxcms_passkey_sign_in" ? attempt : cookie,
      set(name, value) {
        if (name === "haxcms_passkey_sign_in") issuedAttempt = value;
        else issuedCookie = value;
      },
    },
    is: () => !!body,
    get: name => name === "origin" ? requestOrigin : undefined,
    set: (name, value) => headers.set(name, value),
    app: { emit: (_event, error) => { throw error; } },
  };
  await api(context, () => assert.fail(`Unexpected fall-through for ${context.path}`));
  return { status: context.status || 200, body: context.body, cookie: issuedCookie, attempt: issuedAttempt, headers };
}

async function signIn(api, username = credentials.username, password = credentials.password) {
  return call(api, "/local-demo-api/session", { method: "POST", body: { username, password } });
}

function registrationResponse(options, expectedOrigin = origin,
  { publicKey } = generateKeyPairSync("ec", { namedCurve: "P-256" })) {
  const { x, y } = publicKey.export({ format: "jwk" });
  const cose = isoCBOR.encode(new Map([
    [1, 2], [3, -7], [-1, 1], [-2, Buffer.from(x, "base64url")], [-3, Buffer.from(y, "base64url")],
  ]));
  const id = randomBytes(32);
  const authData = Buffer.concat([
    createHash("sha256").update(options.rp.id).digest(),
    Buffer.from([0x45]), // User present, user verified, and attested credential data included.
    Buffer.alloc(4), // Signature counter.
    Buffer.alloc(16), // AAGUID.
    Buffer.from([0, id.length]),
    id,
    cose,
  ]);
  const attestationObject = isoCBOR.encode(new Map([
    ["fmt", "none"], ["attStmt", new Map()], ["authData", authData],
  ]));
  return {
    id: id.toString("base64url"),
    rawId: id.toString("base64url"),
    type: "public-key",
    clientExtensionResults: {},
    response: {
      clientDataJSON: Buffer.from(JSON.stringify({
        type: "webauthn.create", origin: expectedOrigin, challenge: options.challenge,
      })).toString("base64url"),
      attestationObject: Buffer.from(attestationObject).toString("base64url"),
    },
  };
}

function assertion(options, credentialId, userHandle, privateKey, originUrl = origin, counter = 1) {
  const authenticatorData = Buffer.concat([
    createHash("sha256").update(options.rpId).digest(), Buffer.from([0x05]), Buffer.alloc(4),
  ]);
  authenticatorData.writeUInt32BE(counter, 33);
  const clientDataJSON = Buffer.from(JSON.stringify({
    type: "webauthn.get", origin: originUrl, challenge: options.challenge,
  }));
  const signature = sign("sha256", Buffer.concat([
    authenticatorData, createHash("sha256").update(clientDataJSON).digest(),
  ]), privateKey);
  return {
    id: credentialId, rawId: credentialId, type: "public-key", clientExtensionResults: {},
    response: {
      userHandle,
      authenticatorData: authenticatorData.toString("base64url"),
      clientDataJSON: clientDataJSON.toString("base64url"),
      signature: signature.toString("base64url"),
    },
  };
}

test("a self-service account can enroll a durable passkey with a single-use session challenge", async () => {
  const directory = await mkdtemp(join(tmpdir(), "haxcms-passkeys-"));
  const filename = join(directory, "accounts.json");
  const previousAccount = {
    userHandle: randomBytes(32).toString("base64url"),
    passkeys: [{ credentialId: "previous-account-credential" }],
  };
  let time = Date.now();
  const restart = () => createPasskeyApi({ directory, now: () => time, pathPrefix: "/local-demo-api" });

  try {
    await writeFile(filename, JSON.stringify({ version: 1, accounts: { "demo-admin": previousAccount } }));
    let api = restart();
    const options = (cookie, body = { password: credentials.password }) =>
      call(api, "/local-demo-api/passkeys/options", { method: "POST", cookie, body });
    const verify = (cookie, body) => call(api, "/local-demo-api/passkeys", { method: "POST", cookie, body });
    const view = async cookie => (await call(api, "/local-demo-api/session", { cookie })).body.account;
    const loginOptions = (username = credentials.username) => call(api, "/local-demo-api/passkey-sign-in/options", {
      method: "POST", body: { username },
    });
    const passkeyLogin = (attempt, body) => call(api, "/local-demo-api/passkey-sign-in", { method: "POST", attempt, body });

    assert.equal((await options()).status, 401);
    assert.equal((await loginOptions()).status, 200);
    assert.equal((await signIn(api, credentials.username, "wrong-password")).status, 401);
    assert.equal((await signIn(api, "alice", "alice-passkey-demo")).status, 401);
    assert.equal((await signIn(api, "bob", "bob-passkey-demo")).status, 401);
    assert.equal((await signIn(api, "admin", "demo123")).status, 401);
    const replacement = await call(api, "/local-demo-api/signup", {
      method: "POST", body: { username: "admin", password: "a-personal-password" },
    });
    assert.equal(replacement.status, 201);
    assert.deepEqual(await view(replacement.cookie), { username: "admin", passkeys: [] });
    assert.equal(await view(replacement.cookie.split(".")[1]), null);
    assert.equal((await call(api, "/local-demo-api/session", {
      method: "POST", requestOrigin: "https://example.com",
      body: credentials,
    })).status, 403);
    assert.equal((await call(api, "/%2epasskey-data/accounts.json")).status, 404);
    assert.equal((await call(api, "/%2eenv.local")).status, 404);
    assert.equal((await call(api, "/%2evercel/repo.json")).status, 404);

    const signup = await call(api, "/local-demo-api/signup", { method: "POST", body: credentials });
    assert.equal(signup.status, 201);
    let ownerSession = signup.cookie;
    const otherSession = (await signIn(api)).cookie;
    assert.ok(ownerSession && otherSession && ownerSession !== otherSession);
    assert.deepEqual(await view(ownerSession), { username: credentials.username, passkeys: [] });

    const expired = (await options(ownerSession)).body;
    time += 120_001;
    assert.match((await verify(ownerSession, registrationResponse(expired))).body.message, /expired/);

    const enrollmentOptions = (await options(ownerSession)).body;
    assert.equal(enrollmentOptions.user.name, credentials.username);
    assert.notEqual(enrollmentOptions.user.id, previousAccount.userHandle);
    assert.deepEqual(enrollmentOptions.excludeCredentials, []);
    const keys = generateKeyPairSync("ec", { namedCurve: "P-256" });
    const credential = registrationResponse(enrollmentOptions, origin, keys);
    await options(otherSession);
    assert.equal((await verify(otherSession, credential)).status, 400);
    assert.match((await verify(otherSession, credential)).body.message, /already used/);
    const enrolled = await verify(ownerSession, credential);
    assert.equal(enrolled.status, 201);
    assert.equal((await verify(ownerSession, credential)).status, 401);
    assert.equal(await view(ownerSession), null);
    assert.equal(await view(otherSession), null);
    ownerSession = enrolled.cookie;
    assert.equal((await verify(ownerSession, credential)).status, 400);
    assert.equal((await options(ownerSession)).status, 403);

    const data = JSON.parse(await readFile(filename, "utf8"));
    assert.deepEqual(data.accounts["demo-admin"], previousAccount);
    const stored = data.accounts["user:casey"].passkeys;
    assert.deepEqual(stored.map(item => item.credentialId), [credential.id]);
    assert.ok(stored[0].publicKeyCose);
    assert.equal(stored[0].counter, 0);

    const rename = (credentialId, name, cookie) => call(api, "/local-demo-api/passkeys", {
      method: "PATCH", body: { credentialId, name }, cookie,
    });
    assert.equal((await rename(credential.id, "Laptop")).status, 401);
    assert.equal((await rename(credential.id, "   ", ownerSession)).status, 400);
    assert.equal((await rename(credential.id, "x".repeat(81), ownerSession)).status, 400);
    assert.equal((await rename(previousAccount.passkeys[0].credentialId, "Other", ownerSession)).status, 404);
    assert.equal((await rename(credential.id, "  Laptop  ", ownerSession)).body.account.passkeys[0].name, "Laptop");

    api = restart();
    assert.equal(await view(ownerSession), null);
    const unknownAccount = await loginOptions("alice");
    assert.equal(unknownAccount.status, 200);
    assert.ok(unknownAccount.attempt);
    assert.equal(unknownAccount.body.allowCredentials, undefined);
    const expiredLogin = await loginOptions();
    time += 120_001;
    assert.equal((await passkeyLogin(expiredLogin.attempt, {})).status, 400);
    const loginAttempt = await loginOptions();
    assert.equal(loginAttempt.body.allowCredentials, undefined);
    const proof = assertion(loginAttempt.body, credential.id, enrollmentOptions.user.id, keys.privateKey);
    assert.equal((await passkeyLogin(undefined, proof)).status, 400);
    const rejected = await passkeyLogin(loginAttempt.attempt, {
      ...proof, response: { ...proof.response, signature: "AA" },
    });
    assert.equal(rejected.status, 401);
    assert.equal(rejected.cookie, undefined);
    assert.equal((await passkeyLogin(loginAttempt.attempt, proof)).status, 400);

    const wrongUser = await loginOptions();
    const wrongUserProof = assertion(wrongUser.body, credential.id, previousAccount.userHandle, keys.privateKey);
    assert.equal((await passkeyLogin(wrongUser.attempt, wrongUserProof)).status, 401);
    const nextAttempt = await loginOptions();
    const nextProof = assertion(nextAttempt.body, credential.id, enrollmentOptions.user.id, keys.privateKey);
    const accepted = await passkeyLogin(nextAttempt.attempt, nextProof);
    assert.equal(accepted.status, 200);
    assert.equal((await passkeyLogin(nextAttempt.attempt, nextProof)).status, 400);
    assert.equal(JSON.parse(await readFile(filename, "utf8")).accounts["user:casey"].passkeys[0].counter, 1);
    const newSession = accepted.cookie;
    const accountView = await view(newSession);
    assert.deepEqual(accountView.passkeys.map(item => item.credentialId), [credential.id]);
    assert.equal(accountView.passkeys[0].publicKeyCose, undefined);
    assert.equal(accountView.passkeys[0].name, "Laptop");
    const remove = (credentialId, cookie, requestOrigin, password) => call(api, "/local-demo-api/passkeys", {
      method: "DELETE", body: { credentialId, password }, cookie, requestOrigin,
    });
    assert.equal((await remove(credential.id)).status, 401);
    assert.equal((await remove(credential.id, newSession, "https://example.com")).status, 403);
    assert.equal((await remove(previousAccount.passkeys[0].credentialId, newSession)).status, 404);
    const deleted = await remove(credential.id, newSession, origin, credentials.password);
    assert.equal(deleted.status, 200);
    assert.deepEqual(deleted.body.account.passkeys, []);
    const afterDelete = await loginOptions();
    const deletedProof = assertion(afterDelete.body, credential.id, enrollmentOptions.user.id, keys.privateKey, origin, 2);
    assert.equal((await passkeyLogin(afterDelete.attempt, deletedProof)).status, 401);
    assert.equal((await call(api, "/local-demo-api/session", { method: "DELETE", cookie: deleted.cookie })).cookie, null);
    assert.equal(await view(deleted.cookie), null);
    api = restart();
    const reloaded = await view((await signIn(api)).cookie);
    assert.deepEqual(reloaded.passkeys, []);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("configured local origin ignores Host and existing short passwords still work", async t => {
  const directory = await mkdtemp(join(tmpdir(), "haxcms-legacy-password-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const salt = randomBytes(16).toString("base64url");
  const hash = scryptSync("x", salt, 32).toString("base64url");
  const userHandle = randomBytes(32).toString("base64url");
  await writeFile(join(directory, "accounts.json"), JSON.stringify({
    version: 1, accounts: { "user:legacy": { password: { salt, hash }, userHandle, passkeys: [] } },
  }));

  const proxyOrigin = "http://localhost:8765";
  const api = createPasskeyApi({ directory, origin: proxyOrigin, pathPrefix: "/local-demo-api" });
  const body = { username: "legacy", password: "x" };
  const proxyRequest = { method: "POST", host: "upstream.example.net:3000", port: 3000 };
  const accepted = await call(api, "/local-demo-api/session", { ...proxyRequest, body, requestOrigin: proxyOrigin });
  assert.equal(accepted.status, 200);
  assert.equal(accepted.body.account.username, "legacy");
  assert.equal((await call(api, "/local-demo-api/session", { ...proxyRequest, body })).status, 403);
  const enrollment = await call(api, "/local-demo-api/passkeys/options", {
    ...proxyRequest, requestOrigin: proxyOrigin, cookie: accepted.cookie, body: { password: "x" },
  });
  assert.equal(enrollment.status, 200);
  assert.equal(enrollment.body.rp.id, "localhost");

  const direct = createPasskeyApi({ directory, pathPrefix: "/local-demo-api" });
  assert.equal((await call(direct, "/local-demo-api/session", {
    method: "POST", body, port: 8765, host: "localhost:1234", requestOrigin: proxyOrigin,
  })).status, 200);
  assert.equal((await call(direct, "/local-demo-api/session", {
    method: "POST", body, port: 8765, host: "localhost:1234", requestOrigin: "http://localhost:1234",
  })).status, 403);
});

function redisDouble(now = Date.now) {
  const strings = new Map();
  const hashes = new Map();
  const expirations = new Map();
  const calls = [];
  const get = key => {
    if (expirations.get(key) <= now()) {
      strings.delete(key);
      expirations.delete(key);
    }
    return strings.get(key) || null;
  };
  const set = (key, value, lifetime) => {
    strings.set(key, String(value));
    if (lifetime) expirations.set(key, now() + lifetime);
    else expirations.delete(key);
  };
  const remove = key => {
    expirations.delete(key);
    return strings.delete(key);
  };
  const consume = key => {
    const value = get(key);
    remove(key);
    return value;
  };

  function evaluate(script, keyCount, ...parameters) {
    const [session, generationKey, target, replacement] = parameters.slice(0, keyCount);
    const [field, value, lifetime, proofId, priorCounter, nextCounter] = parameters.slice(keyCount);
    if (script.includes("local attempts")) {
      const attempts = Number(get(session)) + 1;
      const remaining = attempts === 1 ? field : expirations.get(session) - now();
      set(session, attempts, remaining);
      return attempts > value ? remaining : 0;
    }
    if (script.includes("local nextCounter")) {
      const hash = hashes.get(session);
      const current = hash && JSON.parse(hash.get(field) || "null");
      if (!current || current.counter !== value) return 0;
      if (value !== lifetime) hash.set(field, JSON.stringify({ ...current, counter: lifetime }));
      return 1;
    }

    const generation = get(generationKey) || "0";
    if (script.includes("generation ~= ARGV")) {
      if (generation !== field) return 0;
      set(session, generation, value);
      return 1;
    }
    assert.match(script, /GET.*KEYS\[1\].*~= generation/);
    if (get(session) !== generation) return -1;
    if (script.includes("GETDEL")) return consume(target);
    if (script.includes("'NX'")) {
      if (get(target)) return 0;
      set(target, field);
      return 1;
    }

    if (keyCount >= 3 && target.endsWith(":passkeys")) {
      const hash = hashes.get(target) || new Map();
      hashes.set(target, hash);
      const verified = proofId && JSON.parse(hash.get(proofId) || "null");
      if (proofId && (!verified || verified.counter !== priorCounter)) return -2;
      if (script.includes("HSETNX")) {
        if (hash.has(field)) return 0;
        hash.set(field, value);
      } else if (script.includes("HDEL")) {
        if (!hash.delete(field)) return 0;
      } else {
        assert.match(script, /credential.name/);
        if (!hash.has(field)) return 0;
        hash.set(field, JSON.stringify({ ...JSON.parse(hash.get(field)), name: value }));
      }
      if (verified && proofId !== field && verified.counter !== nextCounter) {
        hash.set(proofId, JSON.stringify({ ...verified, counter: nextCounter }));
      }
    } else if (script.includes("PSETEX")) {
      set(target, value, field);
    }
    if (script.includes("INCR")) {
      const next = String(Number(generation) + 1);
      set(generationKey, next);
      if (replacement) set(replacement, next, lifetime);
      remove(session);
    }
    return 1;
  }

  return Object.assign(async (url, options) => {
    assert.equal(url, "https://redis.example.com");
    assert.equal(options.method, "POST");
    assert.equal(options.headers.Authorization, "Bearer test-token");
    const query = JSON.parse(options.body);
    calls.push(query);
    const [command, key, ...args] = query;
    let result;
    switch (command) {
      case "GET":
        result = get(key);
        break;
      case "SET": {
        const [value, mode, ttl] = args;
        result = mode === "NX" && get(key) ? null : "OK";
        if (result) set(key, value, ttl);
        break;
      }
      case "DEL":
        result = [key, ...args].filter(remove).length;
        break;
      case "GETDEL":
        result = consume(key);
        break;
      case "HVALS":
        result = [...(hashes.get(key) || new Map()).values()];
        break;
      case "EVAL":
        result = evaluate(key, ...args);
        break;
      default:
        assert.fail(`Unexpected Redis command ${command}`);
    }
    return Response.json({ result });
  }, { calls });
}

test("Vercel accepts the production domain and persists sessions and enrollments across function instances", async () => {
  const productionOrigin = "https://passkeys.example.com";
  const previewOrigin = "https://preview-demo.vercel.app";
  const env = {
    VERCEL_ENV: "production",
    VERCEL_PROJECT_PRODUCTION_URL: new URL(productionOrigin).host,
    VERCEL_URL: new URL(previewOrigin).host,
    UPSTASH_REDIS_REST_URL: "https://redis.example.com",
    UPSTASH_REDIS_REST_TOKEN: "test-token",
  };
  const redis = redisDouble();
  const coldStart = () => createVercelPasskeyHandler(env, redis);
  const request = (handler, path, {
    method = "GET", cookie, body, host = productionOrigin, requestOrigin = host,
  } = {}) => handler(new Request(host + path, {
    method,
    headers: {
      Origin: requestOrigin,
      ...(cookie ? { Cookie: cookie } : {}),
      ...(body ? { "Content-Type": "application/json" } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  }));

  const handler = coldStart();
  const loginPath = "/api/passkeys?route=session";
  const optionsPath = "/api/passkeys?route=options";
  const verifyPath = "/api/passkeys?route=register";
  assert.equal((await request(createVercelPasskeyHandler({}), loginPath)).status, 503);
  assert.equal((await request(handler, loginPath, { host: "https://other.example.com" })).status, 403);
  const override = createVercelPasskeyHandler({ ...env, PASSKEY_ORIGIN: previewOrigin }, redis);
  assert.equal((await request(override, loginPath)).status, 403);
  assert.equal((await request(override, loginPath, { host: previewOrigin })).status, 200);
  assert.equal((await request(handler, optionsPath, { method: "POST" })).status, 401);
  assert.equal((await request(handler, loginPath, {
    method: "POST", body: { username: "admin", password: "demo123" },
  })).status, 401);
  assert.equal((await request(handler, loginPath, {
    method: "POST", body: credentials, requestOrigin: previewOrigin,
  })).status, 403);

  const signup = await request(handler, "/api/passkeys?route=signup", { method: "POST", body: credentials });
  assert.equal(signup.status, 201);
  const login = await request(handler, loginPath, { method: "POST", body: credentials });
  assert.equal(login.status, 200);
  const setCookie = login.headers.get("Set-Cookie");
  assert.match(setCookie, /Path=\/demo-api; Max-Age=28800; HttpOnly; Secure; SameSite=Strict/);
  let cookie = setCookie.split(";")[0];
  assert.deepEqual(await login.json(), { account: { username: credentials.username, passkeys: [] } });

  const issued = await request(coldStart(), optionsPath, { method: "POST", cookie, body: { password: credentials.password } });
  assert.equal(issued.status, 200);
  const options = await issued.json();
  assert.equal(options.rp.id, "passkeys.example.com");

  const wrongOrigin = registrationResponse(options, previewOrigin);
  assert.equal((await request(coldStart(), verifyPath, { method: "POST", cookie, body: wrongOrigin })).status, 400);
  const refreshed = await request(coldStart(), optionsPath, { method: "POST", cookie, body: { password: credentials.password } });
  const keys = generateKeyPairSync("ec", { namedCurve: "P-256" });
  const credential = registrationResponse(await refreshed.json(), productionOrigin, keys);
  const results = await Promise.all([
    request(coldStart(), verifyPath, { method: "POST", cookie, body: credential }),
    request(coldStart(), verifyPath, { method: "POST", cookie, body: credential }),
  ]);
  assert.equal(results.filter(result => result.status === 201).length, 1);
  assert.ok(results.some(result => [400, 401].includes(result.status)));
  assert.deepEqual(await (await request(coldStart(), loginPath, { cookie })).json(), { account: null });
  cookie = results.find(result => result.status === 201).headers.get("Set-Cookie").split(";")[0];

  const account = await request(coldStart(), "/demo-api/session", { cookie });
  assert.equal(account.headers.get("cache-control"), "no-store");
  const listings = (await account.json()).account.passkeys;
  assert.deepEqual(listings.map(item => item.credentialId), [credential.id]);
  assert.equal(listings[0].publicKeyCose, undefined);
  const rename = await request(coldStart(), verifyPath, {
    method: "PATCH", cookie, body: { credentialId: credential.id, name: "Security key" },
  });
  assert.equal(rename.status, 200);
  assert.equal((await rename.json()).account.passkeys[0].name, "Security key");

  const preview = await request(coldStart(), loginPath, { cookie, host: previewOrigin });
  assert.deepEqual(await preview.json(), { account: null });
  const logout = await request(coldStart(), loginPath, { method: "DELETE", cookie });
  assert.match(logout.headers.get("Set-Cookie"), /Max-Age=0/);
  assert.deepEqual(await (await request(coldStart(), loginPath, { cookie })).json(), { account: null });

  const attempt = await request(coldStart(), "/api/passkeys?route=sign-in-options", {
    method: "POST", body: { username: credentials.username },
  });
  assert.equal(attempt.status, 200);
  const attemptCookie = attempt.headers.get("set-cookie").split(";")[0];
  const signInOptions = await attempt.json();
  assert.equal(signInOptions.allowCredentials, undefined);
  const proof = assertion(signInOptions, credential.id, options.user.id, keys.privateKey, productionOrigin);
  const submitProof = () => request(coldStart(), "/api/passkeys?route=sign-in", {
    method: "POST", cookie: attemptCookie, body: proof,
  });
  const accepted = await submitProof();
  assert.equal(accepted.status, 200);
  assert.equal((await accepted.json()).account.passkeys[0].name, "Security key");
  assert.equal((await submitProof()).status, 400);
  const sessionCookie = accepted.headers.getSetCookie().find(header => header.startsWith("haxcms_passkey_session="));
  assert.match(sessionCookie, /Secure; SameSite=Strict/);
  const activeCookie = sessionCookie.split(";")[0];
  assert.equal((await (await request(coldStart(), loginPath, { cookie: activeCookie })).json()).account.username, credentials.username);
  const deletion = await request(coldStart(), verifyPath, {
    method: "DELETE", cookie: activeCookie, body: { credentialId: credential.id, password: credentials.password },
  });
  assert.equal(deletion.status, 200);
  const reloaded = await request(coldStart(), loginPath, { cookie: deletion.headers.get("Set-Cookie").split(";")[0] });
  assert.deepEqual((await reloaded.json()).account.passkeys, []);
});

test("hosted WebAuthn uses the configured origin and RP ID for registration and sign-in", async () => {
  const hostedOrigin = "https://login.example.com";
  const env = {
    PASSKEY_ORIGIN: hostedOrigin, PASSKEY_RP_ID: "example.com",
    UPSTASH_REDIS_REST_URL: "https://redis.example.com", UPSTASH_REDIS_REST_TOKEN: "test-token",
  };
  const redis = redisDouble();
  const request = (route, body, cookie, config = env, urlOrigin = hostedOrigin) =>
    createVercelPasskeyHandler(config, redis)(new Request(`${urlOrigin}/api/passkeys?route=${route}`, {
      method: "POST",
      headers: { Origin: hostedOrigin, "Content-Type": "application/json", Cookie: cookie || "" },
      body: JSON.stringify(body),
    }));
  const cookieFrom = response => response.headers.getSetCookie()[0].split(";")[0];

  assert.equal((await request("sign-in-options", credentials, undefined, {
    ...env, PASSKEY_RP_ID: "other.example.net",
  })).status, 503);
  assert.equal((await request("sign-in-options", credentials, undefined, env, "https://other.example.com")).status, 403);

  const signup = await request("signup", credentials);
  assert.equal(signup.status, 201);
  const cookie = cookieFrom(signup);
  const getRegistration = async () => (await request("options", { password: credentials.password }, cookie)).json();
  const wrongRP = await getRegistration();
  wrongRP.rp.id = "login.example.com";
  assert.equal((await request("register", registrationResponse(wrongRP, hostedOrigin), cookie)).status, 400);

  const options = await getRegistration();
  assert.equal(options.rp.id, "example.com");
  const keys = generateKeyPairSync("ec", { namedCurve: "P-256" });
  const credential = registrationResponse(options, hostedOrigin, keys);
  assert.equal((await request("register", credential, cookie)).status, 201);
  const prompt = await request("sign-in-options", { username: credentials.username });
  const signIn = await prompt.json();
  assert.equal(signIn.rpId, "example.com");
  const proof = assertion(signIn, credential.id, options.user.id, keys.privateKey, hostedOrigin);
  assert.equal((await request("sign-in", proof, cookieFrom(prompt))).status, 200);
});

async function verifySelfServiceAccounts(start, originUrl) {
  let request = start();
  const chris = { username: "Chris", password: "cp" };
  const robin = { username: "robin", password: "robin-demo-password" };
  const signup = body => request("/signup", { method: "POST", body });
  const enroll = async (cookie, keys, password) => {
    const options = await request("/passkeys/options", { method: "POST", cookie, body: { password } });
    assert.equal(options.status, 200);
    const response = registrationResponse(options.body, originUrl, keys);
    const verified = await request("/passkeys", { method: "POST", cookie, body: response });
    assert.equal(verified.status, 201);
    return { options: options.body, id: response.id, cookie: verified.cookie };
  };
  const signInOptions = username => request("/passkey-sign-in/options", { method: "POST", body: { username } });
  assert.equal((await signup({ ...chris, username: "../chris" })).status, 400);
  assert.equal((await signup({ ...chris, password: "" })).status, 400);
  assert.equal((await signup({ ...chris, password: "x" })).status, 400);
  assert.equal((await signup({ ...chris, password: "  " })).status, 400);
  assert.equal((await signup({ ...chris, password: "x".repeat(129) })).status, 400);
  const results = await Promise.all([signup(chris), signup({ ...chris, username: "chris" })]);
  assert.deepEqual(results.map(result => result.status).sort(), [201, 409]);
  const chrisAccount = results.find(result => result.status === 201);
  assert.deepEqual(chrisAccount.body.account, { username: "chris", passkeys: [] });
  const robinAccount = await signup(robin);
  assert.equal(robinAccount.status, 201);
  assert.equal((await signInOptions("robin")).status, 200);

  const chrisKeys = generateKeyPairSync("ec", { namedCurve: "P-256" });
  const first = await enroll(chrisAccount.cookie, chrisKeys, chris.password);
  const second = await enroll(robinAccount.cookie, generateKeyPairSync("ec", { namedCurve: "P-256" }), robin.password);
  assert.equal(first.options.user.name, "chris");
  assert.equal(second.options.user.name, "robin");
  assert.notEqual(first.options.user.id, second.options.user.id);
  for (const method of ["PATCH", "DELETE"]) {
    assert.equal((await request("/passkeys", {
      method, cookie: second.cookie, body: { credentialId: first.id, name: "Wrong owner" },
    })).status, 404);
  }

  request = start();
  const wrongPassword = await request("/session", {
    method: "POST", body: { username: "chris", password: robin.password },
  });
  assert.equal(wrongPassword.status, 401);
  const returnedRobin = await request("/session", { method: "POST", body: robin });
  assert.deepEqual(returnedRobin.body.account.passkeys.map(item => item.credentialId), [second.id]);
  const returnedChris = await request("/session", { method: "POST", body: chris });
  assert.deepEqual(returnedChris.body.account.passkeys.map(item => item.credentialId), [first.id]);
  const robinAttempt = await signInOptions("robin");
  assert.equal(robinAttempt.body.allowCredentials, undefined);
  const wrongProof = assertion(robinAttempt.body, first.id, first.options.user.id, chrisKeys.privateKey, originUrl);
  assert.equal((await request("/passkey-sign-in", { method: "POST", attempt: robinAttempt.attempt, body: wrongProof })).status, 401);

  const chrisAttempt = await signInOptions("Chris");
  assert.equal(chrisAttempt.body.allowCredentials, undefined);
  const proof = assertion(chrisAttempt.body, first.id, first.options.user.id, chrisKeys.privateKey, originUrl);
  const signedIn = await request("/passkey-sign-in", {
    method: "POST", cookie: returnedRobin.cookie, attempt: chrisAttempt.attempt, body: proof,
  });
  assert.equal(signedIn.status, 200);
  assert.equal(signedIn.body.account.username, "chris");
  assert.deepEqual(signedIn.body.account.passkeys.map(item => item.credentialId), [first.id]);
  assert.deepEqual((await request("/session", { cookie: returnedRobin.cookie })).body, { account: null });
}

test("local self-service accounts isolate credentials across a restart", async () => {
  const directory = await mkdtemp(join(tmpdir(), "haxcms-signup-"));
  try {
    await verifySelfServiceAccounts(() => {
      const api = createPasskeyApi({ directory, pathPrefix: "/local-demo-api" });
      return (path, options) => call(api, "/local-demo-api" + path, options);
    }, origin);
    const data = await readFile(join(directory, "accounts.json"), "utf8");
    assert.doesNotMatch(data, /"cp"|"robin-demo-password"/);
    assert.ok(JSON.parse(data).accounts["user:chris"].password.hash);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("hosted self-service accounts isolate credentials across function instances", async () => {
  const hostedOrigin = "https://passkeys.example.com";
  const redis = redisDouble();
  const env = {
    PASSKEY_ORIGIN: hostedOrigin,
    UPSTASH_REDIS_REST_URL: "https://redis.example.com",
    UPSTASH_REDIS_REST_TOKEN: "test-token",
  };
  await verifySelfServiceAccounts(() => {
    const handler = createVercelPasskeyHandler(env, redis);
    return async (path, { method = "GET", cookie, attempt, body } = {}) => {
      const cookies = [cookie && "haxcms_passkey_session=" + cookie, attempt && "haxcms_passkey_sign_in=" + attempt];
      const response = await handler(new Request(hostedOrigin + (path === "/signup" ? "/api/passkeys?route=signup" : "/demo-api" + path), {
        method,
        headers: { Origin: hostedOrigin, Cookie: cookies.filter(Boolean).join("; "), "Content-Type": "application/json" },
        body: body ? JSON.stringify(body) : undefined,
      }));
      const issued = name => response.headers.getSetCookie().find(value => value.startsWith(name + "="))
        ?.split(";")[0].slice(name.length + 1);
      return { status: response.status, body: await response.json(),
        cookie: issued("haxcms_passkey_session"), attempt: issued("haxcms_passkey_sign_in") };
    };
  }, hostedOrigin);
});

for (const backend of ["local", "hosted"]) {
  test(`${backend}: fresh proof is single-use, action-bound, and required for enrollment changes`, async t => {
    const { request, advance, originUrl, redis } = await securityHarness(t, backend);
    const { username, password } = credentials;
    const signup = await request("/signup", { method: "POST", body: credentials });
    assert.equal(signup.status, 201);
    const login = () => request("/session", { method: "POST", body: credentials });
    const view = async cookie => (await request("/session", { cookie })).body.account;
    const options = (cookie, body = {}) => request("/passkeys/options", { method: "POST", cookie, body });
    const register = (cookie, body) => request("/passkeys", { method: "POST", cookie, body });
    const remove = (cookie, credentialId, proof) =>
      request("/passkeys", { method: "DELETE", cookie, body: { credentialId, ...proof } });
    const verifyOptions = (cookie, action, credentialId) =>
      request("/passkeys/verification/options", { method: "POST", cookie, body: { action, credentialId } });
    const signInOptions = username => request("/passkey-sign-in/options", { method: "POST", body: { username } });

    const [unregistered, unknown] = await Promise.all([signInOptions(username), signInOptions("no-account")]);
    assert.equal(unregistered.status, 200);
    assert.equal(unknown.status, 200);
    const publicOptions = ({ challenge, ...rest }) => rest;
    assert.deepEqual(publicOptions(unregistered.body), publicOptions(unknown.body));
    assert.equal(unregistered.body.allowCredentials, undefined);
    assert.ok(unregistered.attempt && unknown.attempt);
    const invalidProof = attempt => request("/passkey-sign-in", {
      method: "POST", attempt, body: { id: "unknown", response: {} },
    });
    const rejections = await Promise.all([invalidProof(unregistered.attempt), invalidProof(unknown.attempt)]);
    assert.equal(rejections[0].status, 401);
    assert.equal(rejections[1].status, 401);
    assert.deepEqual(rejections[0].body, rejections[1].body);

    const firstSession = (await login()).cookie;
    const otherSession = (await login()).cookie;
    assert.equal((await options(firstSession)).status, 403);
    assert.equal((await options(firstSession, { password: "wrong" })).status, 403);
    assert.equal((await verifyOptions(firstSession, "add")).status, 403);
    assert.equal((await register(firstSession, {})).status, 400);
    assert.deepEqual((await view(firstSession)).passkeys, []);

    const firstOptions = await options(firstSession, { password });
    assert.equal(firstOptions.status, 200);
    const keys = generateKeyPairSync("ec", { namedCurve: "P-256" });
    const first = registrationResponse(firstOptions.body, originUrl, keys);
    assert.equal((await register(otherSession, first)).status, 400);
    const enrolled = await register(firstSession, first);
    assert.equal(enrolled.status, 201);
    const active = enrolled.cookie;
    assert.notEqual(active, firstSession);
    assert.equal(await view(firstSession), null);
    assert.equal(await view(otherSession), null);
    const publicEnrolled = await signInOptions(username);
    assert.equal(publicEnrolled.status, 200);
    assert.ok(publicEnrolled.attempt);
    assert.deepEqual(publicOptions(publicEnrolled.body), publicOptions(unknown.body));

    const parallelSession = (await login()).cookie;
    assert.equal((await options(active, { password })).status, 403);
    assert.equal((await remove(active, first.id)).status, 403);
    assert.equal((await verifyOptions(active, "remove", first.id)).status, 403);
    const makeProof = (options, counter = 1) =>
      assertion(options.body, first.id, firstOptions.body.user.id, keys.privateKey, originUrl, counter);
    const signInProof = makeProof(publicEnrolled);
    assert.equal((await remove(active, first.id, { assertion: signInProof })).status, 403);
    assert.equal((await options(active, { assertion: signInProof })).status, 403);
    assert.equal((await remove(active, first.id, { password: "wrong" })).status, 403);

    const stale = await verifyOptions(active, "add");
    advance(120_001);
    assert.equal((await options(active, { assertion: makeProof(stale) })).status, 403);
    const stepUp = await verifyOptions(active, "add");
    assert.equal(stepUp.status, 200);
    assert.deepEqual(stepUp.body.allowCredentials.map(item => item.id), [first.id]);
    const abandonedProof = makeProof(stepUp);
    assert.equal((await options(parallelSession, { assertion: abandonedProof })).status, 403);
    const abandoned = await options(active, { assertion: abandonedProof });
    assert.equal(abandoned.status, 200);
    advance(120_001);
    const expiredEnrollment = registrationResponse(abandoned.body, originUrl);
    assert.equal((await register(active, expiredEnrollment)).status, 400);
    assert.deepEqual((await view(active)).passkeys.map(item => item.credentialId), [first.id]);
    // The unused enrollment also leaves the verifying credential's counter unchanged.
    const secondProof = makeProof(await verifyOptions(active, "add"));
    const secondOptions = await options(active, { assertion: secondProof });
    assert.equal(secondOptions.status, 200);
    assert.deepEqual(secondOptions.body.excludeCredentials.map(item => item.id), [first.id]);
    assert.equal((await options(active, { assertion: secondProof })).status, 403);
    const second = registrationResponse(secondOptions.body, originUrl);
    const addedSecond = await register(active, second);
    assert.equal(addedSecond.status, 201);
    assert.equal(await view(parallelSession), null);

    const bothCookie = addedSecond.cookie;
    const bothOtherCookie = (await login()).cookie;
    assert.equal((await remove(bothCookie, second.id)).status, 403);
    const wrongAction = await verifyOptions(bothCookie, "add");
    assert.equal((await remove(bothCookie, second.id, { assertion: makeProof(wrongAction, 2) })).status, 403);
    const wrongTarget = await verifyOptions(bothCookie, "remove", first.id);
    assert.equal((await remove(bothCookie, second.id, { assertion: makeProof(wrongTarget, 2) })).status, 403);
    const removal = await verifyOptions(bothCookie, "remove", second.id);
    const removalProof = { assertion: makeProof(removal, 2) };
    const passkeyRemoval = await remove(bothCookie, second.id, removalProof);
    assert.equal(passkeyRemoval.status, 200);
    assert.deepEqual(passkeyRemoval.body.account.passkeys.map(item => item.credentialId), [first.id]);
    assert.equal(await view(bothCookie), null);
    assert.equal(await view(bothOtherCookie), null);

    const freshAdd = await verifyOptions(passkeyRemoval.cookie, "add");
    const thirdOptions = await options(passkeyRemoval.cookie, { assertion: makeProof(freshAdd, 3) });
    assert.equal(thirdOptions.status, 200);
    const third = registrationResponse(thirdOptions.body, originUrl);
    const addedThird = await register(passkeyRemoval.cookie, third);
    assert.equal(addedThird.status, 201);

    const otherRemovalSession = (await login()).cookie;
    const removals = await Promise.all([
      remove(addedThird.cookie, third.id, { password }),
      remove(otherRemovalSession, first.id, { password }),
    ]);
    // A stale session cannot commit the second change, even when both requests are authorized.
    assert.equal(removals.filter(result => result.status === 200).length, 1);
    assert.ok(removals.some(result => result.status === 401));
    const removed = removals.find(result => result.status === 200);
    assert.equal(await view(addedThird.cookie), null);
    assert.equal(await view(otherRemovalSession), null);
    assert.equal((await view(removed.cookie)).passkeys.length, 1);

    const last = removed.body.account.passkeys[0].credentialId;
    assert.equal((await remove(removed.cookie, last, removalProof)).status, 403);
    assert.equal((await remove(removed.cookie, last, { password: "wrong" })).status, 403);
    const lastRemoved = await remove(removed.cookie, last, { password });
    assert.equal(lastRemoved.status, 200);
    assert.deepEqual(lastRemoved.body.account.passkeys, []);
    assert.equal(await view(removed.cookie), null);

    const remote = (await login()).cookie;
    const pendingEnrollment = await options(remote, { password });
    const logout = await request("/session", { method: "DELETE", cookie: remote });
    assert.equal(logout.status, 200);
    assert.ok(await view(lastRemoved.cookie));
    assert.equal(await view(remote), null);
    assert.equal((await register(remote, registrationResponse(pendingEnrollment.body, originUrl))).status, 401);
    assert.ok(await view((await login()).cookie));

    if (redis) {
      const commands = JSON.stringify(redis.calls);
      for (const cookie of [firstSession, active, bothCookie, lastRemoved.cookie, remote, unknown.attempt]) {
        const raw = cookie.split(".").at(-1);
        assert.ok(!commands.includes(raw), "Raw bearer tokens must stay out of Redis commands");
        assert.ok(commands.includes(createHash("sha256").update(raw).digest("hex")));
      }
    }
  });

  test(`${backend}: a verified recovery email can authorize a replacement passkey`, async t => {
    const messages = [];
    const { request, originUrl, advance } = await securityHarness(t, backend, messages);
    const { password } = credentials;
    const email = "owner@example.com";
    const post = (path, cookie, body) => request(path, { method: "POST", cookie, body });
    const signup = await post("/signup", undefined, credentials);
    const initial = signup.cookie;
    assert.equal(signup.body.account.recoveryEmailVerified, false);
    assert.equal((await post("/recovery/passkey", initial, { password })).status, 403);

    const options = await post("/passkeys/options", initial, { password });
    const keys = generateKeyPairSync("ec", { namedCurve: "P-256" });
    const original = registrationResponse(options.body, originUrl, keys);
    const enrolled = await post("/passkeys", initial, original);
    assert.equal(enrolled.status, 201);
    const active = enrolled.cookie;
    assert.equal((await post("/recovery/email", active, { email, password })).status, 403);
    assert.equal(messages.length, 0);

    const proveEmail = async () => {
      const stepUp = await post("/passkeys/verification/options", active, { action: "recovery-email", email });
      assert.equal(stepUp.status, 200);
      return assertion(stepUp.body, original.id, options.body.user.id, keys.privateKey, originUrl);
    };
    assert.equal((await post("/recovery/email", active, {
      email: "other@example.net", assertion: await proveEmail(),
    })).status, 403);
    assert.equal(messages.length, 0);
    const emailSetup = await post("/recovery/email", active, { email, assertion: await proveEmail() });
    assert.equal(emailSetup.status, 200);
    assert.deepEqual(emailSetup.body, { sent: true });
    assert.equal(messages[0].email, email);
    assert.match(messages[0].code, /^\d{6}$/);
    const verified = await post("/recovery/email/verify", active, { code: messages[0].code });
    assert.equal(verified.status, 200);
    assert.ok(verified.body.account.recoveryEmailVerified);
    assert.equal((await post("/recovery/email/verify", active, { code: messages[0].code })).status, 403);
    assert.equal((await post("/recovery/email", active, { email: "other@example.net", password })).status, 409);

    const other = (await post("/session", undefined, credentials)).cookie;
    assert.equal((await post("/recovery/passkey", active, { password: "wrong" })).status, 403);
    assert.equal((await post("/passkeys/options", active, { password })).status, 403);
    assert.equal((await post("/recovery/passkey", active, { password, email: "other@example.net" })).status, 200);
    assert.equal(messages[1].email, email);
    const code = messages[1].code;
    assert.equal((await post("/recovery/passkey/options", other, { code })).status, 403);
    assert.equal((await post("/recovery/email/verify", active, { code })).status, 403);
    const invalid = code === "000000" ? "000001" : "000000";
    assert.equal((await post("/recovery/passkey/options", active, { code: invalid })).status, 403);
    assert.equal((await post("/recovery/passkey/options", active, { code })).status, 403);

    assert.equal((await post("/recovery/passkey", active, { password })).status, 200);
    advance(600_001);
    assert.equal((await post("/recovery/passkey/options", active, { code: messages[2].code })).status, 403);
    assert.equal((await post("/recovery/passkey", active, { password })).status, 200);
    const replacementCode = messages[3].code;
    const replacementOptions = await post("/recovery/passkey/options", active, { code: replacementCode });
    assert.equal(replacementOptions.status, 200);
    assert.equal((await post("/recovery/passkey/options", active, { code: replacementCode })).status, 403);
    const replacement = registrationResponse(replacementOptions.body, originUrl);
    const recovered = await post("/passkeys", active, replacement);
    assert.equal(recovered.status, 201);
    assert.deepEqual(recovered.body.account.passkeys.map(item => item.credentialId), [original.id, replacement.id]);
    assert.deepEqual((await request("/session", { cookie: other })).body, { account: null });
  });

  test(`${backend}: signup, password login, and passkey options have independent expiring limits`, async t => {
    const { request, advance } = await securityHarness(t, backend);
    const signup = index => request("/signup", {
      method: "POST", body: { username: `user-${index}`, password: "signup-example-password" },
    });
    const login = (username, password = "wrong") => request("/session", { method: "POST", body: { username, password } });
    const passkeyOptions = index => request("/passkey-sign-in/options", {
      method: "POST", body: { username: `user-${index}` },
    });

    const signups = await Promise.all(Array.from({ length: 9 }, (_, index) => signup(index)));
    assert.equal(signups.filter(result => result.status === 201).length, 8);
    assert.equal(signups.find(result => result.status === 429).headers.get("Retry-After"), "60");
    const sameAccount = await Promise.all(Array.from({ length: 13 }, (_, index) =>
      login(index % 2 ? "  CASEY  " : credentials.username)));
    assert.equal(sameAccount.filter(result => result.status === 401).length, 12);
    assert.equal(sameAccount.find(result => result.status === 429).headers.get("Retry-After"), "60");
    const otherAccounts = await Promise.all(Array.from({ length: 18 }, (_, index) => login(`unknown-${index}`)));
    assert.equal(otherAccounts.filter(result => result.status === 401).length, 17);
    assert.equal(otherAccounts.filter(result => result.status === 429).length, 1);
    const prompts = await Promise.all(Array.from({ length: 31 }, (_, index) => passkeyOptions(index)));
    assert.equal(prompts.filter(result => result.status === 200).length, 30);
    assert.equal(prompts.find(result => result.status === 429).headers.get("Retry-After"), "60");

    advance(60_001);
    assert.equal((await signup(40)).status, 201);
    assert.equal((await request("/signup", { method: "POST", body: credentials })).status, 201);
    assert.equal((await login(credentials.username, credentials.password)).status, 200);
    assert.equal((await passkeyOptions(0)).status, 200);
  });
}

async function securityHarness(t, backend, messages) {
  let time = Date.now();
  const now = () => time;
  const advance = ms => { time += ms; };
  if (backend === "local") {
    const directory = await mkdtemp(join(tmpdir(), "haxcms-security-"));
    t.after(() => rm(directory, { recursive: true, force: true }));
    const api = createPasskeyApi({
      directory, now, pathPrefix: "/local-demo-api",
      sendRecoveryCode: messages && ((email, code) => messages.push({ email, code })),
    });
    return { advance, originUrl: origin, request: (path, options) => call(api, "/local-demo-api" + path, options) };
  }

  const redis = redisDouble(now);
  const originUrl = "https://passkeys.example.com";
  const env = {
    PASSKEY_ORIGIN: originUrl,
    UPSTASH_REDIS_REST_URL: "https://redis.example.com",
    UPSTASH_REDIS_REST_TOKEN: "test-token",
    ...(messages ? {
      RESEND_API_KEY: "resend-test-key",
      PASSKEY_RECOVERY_FROM: "recovery@example.com",
      PASSKEY_RECOVERY_SECRET: "test-only-recovery-secret-with-more-than-32-characters",
    } : {}),
  };
  const fetchImpl = (url, options) => {
    if (messages && url === "https://api.resend.com/emails") {
      assert.equal(options.headers.Authorization, "Bearer resend-test-key");
      const mail = JSON.parse(options.body);
      assert.equal(mail.from, env.PASSKEY_RECOVERY_FROM);
      messages.push({ email: mail.to[0], code: mail.text.match(/\b\d{6}\b/)[0] });
      return Response.json({ id: "message" });
    }
    return redis(url, options);
  };
  const rewrites = {
    "/passkeys/verification/options": "/api/passkeys?route=verify-options",
    "/recovery/email": "/api/passkeys?route=recovery-email",
    "/recovery/email/verify": "/api/passkeys?route=recovery-email-verify",
    "/recovery/passkey": "/api/passkeys?route=recovery-passkey",
    "/recovery/passkey/options": "/api/passkeys?route=recovery-passkey-options",
  };
  const request = async (path, { method = "GET", cookie, attempt, body } = {}) => {
    const handler = createVercelPasskeyHandler(env, fetchImpl);
    const cookies = [cookie && "haxcms_passkey_session=" + cookie, attempt && "haxcms_passkey_sign_in=" + attempt];
    const endpoint = rewrites[path] || "/demo-api" + path;
    const response = await handler(new Request(originUrl + endpoint, {
      method,
      headers: {
        Origin: originUrl, Cookie: cookies.filter(Boolean).join("; "), "Content-Type": "application/json",
        "x-vercel-forwarded-for": "203.0.113.10",
      },
      body: body ? JSON.stringify(body) : undefined,
    }));
    const issued = name => response.headers.getSetCookie().find(value => value.startsWith(name + "="))
      ?.split(";")[0].slice(name.length + 1);
    return { status: response.status, headers: response.headers, body: await response.json(),
      cookie: issued("haxcms_passkey_session"), attempt: issued("haxcms_passkey_sign_in") };
  };
  return { advance, originUrl, request, redis };
}

