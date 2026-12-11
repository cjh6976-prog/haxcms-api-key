// Adapted from bpark5/haxcms-passkey-demo (46754aa): added payload-bound settings verification.
import { createHash, createHmac, randomInt, randomBytes, scrypt, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";
import {
  generateAuthenticationOptions, generateRegistrationOptions,
  verifyAuthenticationResponse, verifyRegistrationResponse,
} from "@simplewebauthn/server";
import { createLocalPasskeyStateFactory } from "./local-passkey-state.mjs";
import { createLocalRateLimiter } from "./local-rate-limiter.mjs";
import { privateDirectory } from "./passkey-store.mjs";

const challengeLifetime = 120_000;
const recoveryLifetime = 10 * 60_000;
const sessionLifetime = 8 * 60 * 60 * 1000;
const minimumPasswordLength = 2;
const maximumPasswordLength = 128;
export const apiPath = "/demo-api";
const cookieName = "haxcms_passkey_session";
const signInCookie = "haxcms_passkey_sign_in";
const usernamePattern = /^[a-z0-9][a-z0-9_-]{2,31}$/;
const tokenPattern = /^[A-Za-z0-9_-]{43}$/;
const derivePassword = promisify(scrypt);
const routes = {
  "/settings/options": ["POST"],
  "/settings/verify": ["POST"],
  "/session": ["GET", "POST", "DELETE"],
  "/signup": ["POST"],
  "/passkey-sign-in/options": ["POST"],
  "/passkey-sign-in": ["POST"],
  "/passkeys/verification/options": ["POST"],
  "/recovery/email": ["POST"],
  "/recovery/email/verify": ["POST"],
  "/recovery/passkey": ["POST"],
  "/recovery/passkey/options": ["POST"],
  "/passkeys/options": ["POST"],
  "/passkeys": ["POST", "PATCH", "DELETE"],
};

function digest(value) {
  return createHash("sha256").update(value).digest("hex");
}

function readToken(context, name, options) {
  const cookie = context.cookies.get(name, options);
  if (typeof cookie !== "string") return undefined;
  const [username, id, extra] = cookie.split(".");
  if (!extra && usernamePattern.test(username) && tokenPattern.test(id) && cookie === `${username}.${id}`) {
    return { username, id: digest(id) };
  }
}

function createToken(username) {
  const id = randomBytes(32).toString("base64url");
  return { id: digest(id), value: `${username}.${id}` };
}

function normalizeUsername(value) {
  return typeof value === "string" ? value.trim().toLowerCase() : "";
}

function requestError(status, message) {
  return Object.assign(new Error(message), { status });
}

function readRecoveryAddress(value) {
  const email = typeof value === "string" ? value.trim() : "";
  if (email.length > 254 || !/^[^\s@,;<>"\\]+@[a-z0-9.-]+\.[a-z]{2,}$/i.test(email)) {
    throw requestError(400, "Enter a valid email address.");
  }
  return email;
}

async function readJSON(context) {
  if (!context.is("application/json")) throw requestError(415, "Send an application/json body.");
  const chunks = [];
  let size = 0;
  for await (const chunk of context.req || []) {
    size += chunk.length;
    if (size > 32_768) throw requestError(413, "Request is too large.");
    chunks.push(chunk);
  }
  let result;
  try {
    result = JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    throw requestError(400, "Invalid JSON request.");
  }
  if (!result || typeof result !== "object" || Array.isArray(result)) {
    throw requestError(400, "Send a JSON object.");
  }
  return result;
}

export function createPasskeyApi({
  directory,
  now = Date.now,
  pathPrefix = apiPath,
  createState = createLocalPasskeyStateFactory({ directory, now }),
  limitAttempt = createLocalRateLimiter(now),
  clientAddress = context => context.req && context.req.socket && context.req.socket.remoteAddress,
  origin: configuredOrigin,
  rpID = "localhost",
  sendRecoveryCode,
  recoverySecret = randomBytes(32),
} = {}) {
  const fallbackPassword = {
    salt: randomBytes(16).toString("base64url"), hash: randomBytes(32).toString("base64url"),
  };
  const stateFor = username => createState(`user:${username}`);

  async function accountSummary(username, state) {
    const { passkeys } = await state.account();
    return {
      username,
      ...(sendRecoveryCode ? { recoveryEmailVerified: !!await state.recoveryEmail() } : {}),
      passkeys: passkeys.map(({ credentialId, createdAt, name }) => ({ credentialId, createdAt, name })),
    };
  }

  async function deleteSession(token) {
    if (token) await stateFor(token.username).deleteSession(token.id);
  }

  function setSessionCookie(context, token, options) {
    context.cookies.set(cookieName, token.value, { ...options, maxAge: sessionLifetime });
  }

  async function signIn(context, username, state, previousToken, options, generation) {
    const account = await accountSummary(username, state);
    const token = createToken(username);
    if (!await state.createSession(token.id, sessionLifetime, generation)) {
      throw requestError(409, "Account security changed. Try signing in again.");
    }
    await deleteSession(previousToken);
    setSessionCookie(context, token, options);
    context.body = { account };
  }

  async function rateLimit(context, scope, key, limit, lifetime = 60_000) {
    const retryIn = await limitAttempt(`${scope}:${digest(key)}`, limit, lifetime);
    if (retryIn > 0) {
      context.set("Retry-After", String(Math.ceil(retryIn / 1000)));
      throw requestError(429, "Too many attempts. Try again later.");
    }
  }

  async function verifyPassword(state, password) {
    const record = state && await state.password();
    const { salt, hash } = record || fallbackPassword;
    const valid = typeof password === "string" && [...password].length <= maximumPasswordLength &&
      timingSafeEqual(await derivePassword(password, salt, 32), Buffer.from(hash, "base64url"));
    return !!record && valid;
  }

  async function authenticationOptions(passkeys) {
    return generateAuthenticationOptions({
      rpID,
      userVerification: "required",
      timeout: challengeLifetime,
      allowCredentials: passkeys && passkeys.map(({ credentialId, transports }) => ({ id: credentialId, transports })),
    });
  }

  async function verifyAssertion(account, origin, pending, response, requireHandle) {
    const credential = account && account.passkeys.find(passkey => passkey.credentialId === response.id);
    const returnedHandle = response.response && response.response.userHandle;
    if (!credential || !response.response || ((requireHandle || returnedHandle != null) &&
      returnedHandle !== account.userHandle)) return false;

    let result;
    try {
      result = await verifyAuthenticationResponse({
        response,
        expectedChallenge: pending.challenge,
        expectedOrigin: origin,
        expectedRPID: rpID,
        requireUserVerification: true,
        credential: {
          id: credential.credentialId,
          publicKey: Buffer.from(credential.publicKeyCose, "base64url"),
          counter: credential.counter,
        },
      });
    } catch {
      return false;
    }
    if (!result.verified || pending.expiresAt <= now()) return;
    return { credentialId: credential.credentialId, counter: credential.counter,
      nextCounter: result.authenticationInfo.newCounter };
  }

  function freshAtOrigin(pending, origin) {
    return pending && pending.origin === origin && pending.expiresAt > now();
  }

  async function signInWithPasskey(context, route, origin, sessionToken, cookieOptions, address) {
    const attempt = readToken(context, signInCookie, cookieOptions);
    if (route.endsWith("/options")) {
      await rateLimit(context, "sign-in-options", address, 30);
    }
    const attemptState = attempt && stateFor(attempt.username);
    const pending = attempt && await attemptState.consumeSignInChallenge(attempt.id);
    if (route.endsWith("/options")) {
      const { username: submittedUsername } = await readJSON(context);
      const username = normalizeUsername(submittedUsername);
      if (!usernamePattern.test(username)) throw requestError(400, "Enter a valid username.");
      // Discoverable credentials let every username receive the same options without a lookup.
      const options = await authenticationOptions();
      const token = createToken(username);
      await stateFor(username).saveSignInChallenge(token.id, {
        challenge: options.challenge, origin, expiresAt: now() + challengeLifetime,
      }, challengeLifetime);
      context.cookies.set(signInCookie, token.value, { ...cookieOptions, maxAge: challengeLifetime });
      context.body = options;
      return;
    }

    context.cookies.set(signInCookie, null, cookieOptions);
    if (!freshAtOrigin(pending, origin)) {
      throw requestError(400, "The passkey sign-in request expired or was already used. Try again.");
    }
    const response = await readJSON(context);
    const generation = await attemptState.generation();
    const account = await attemptState.account({ createHandle: false });
    const assertion = await verifyAssertion(account, origin, pending, response, true);
    if (!assertion || !await attemptState.updateCounter(assertion, assertion.nextCounter)) {
      throw requestError(401, "Could not verify the passkey. Try again.");
    }
    await signIn(context, attempt.username, attemptState, sessionToken, cookieOptions, generation);
  }

  function verificationRule(action, credentialId, passkeys) {
    if ((action === "add" || action === "recovery-email") && credentialId === undefined) return passkeys.length ? "passkey" : "password";
    if (action !== "remove" || typeof credentialId !== "string" || !credentialId) {
      throw requestError(400, "Send a valid passkey action and credential ID.");
    }
    if (!passkeys.some(passkey => passkey.credentialId === credentialId)) {
      throw requestError(404, "This passkey isn't enrolled for this account.");
    }
    return passkeys.length === 1 ? "password" : "either";
  }

  async function verifyChange(context, state, session, account, origin, action, body) {
    const { credentialId } = body;
    const pending = await state.consumeChallenge(session.id, "verification");
    if (!await state.hasSession(session.id)) throw requestError(401, "Your session ended. Sign in again.");
    const rule = verificationRule(action, credentialId, account.passkeys);
    if (Object.hasOwn(body, "password") && rule !== "passkey") {
      await rateLimit(context, "confirmation", session.username, 12);
      if (!await verifyPassword(state, body.password)) {
        throw requestError(403, "Your password was incorrect.");
      }
      return { expiresAt: now() + challengeLifetime };
    }
    if (rule === "password") throw requestError(403, "Confirm your password to continue.");
    const matches = freshAtOrigin(pending, origin) && pending.action === action &&
      pending.credentialId === credentialId && pending.email === body.email && body.assertion;
    const proof = matches && await verifyAssertion(account, origin, pending, body.assertion, false);
    if (!proof) throw requestError(403, "Verify with an enrolled passkey to continue.");
    return { expiresAt: pending.expiresAt, proof };
  }

  function codeDigest(digest, action, code) {
    return createHmac("sha256", recoverySecret).update(JSON.stringify([digest, action, code])).digest();
  }

  async function issueRecoveryCode(context, state, session, origin, address, kind, email) {
    await rateLimit(context, "recovery-mail-ip", address, 10, recoveryLifetime);
    await rateLimit(context, "recovery-mail-account", session.username, 3, recoveryLifetime);
    const code = String(randomInt(1_000_000)).padStart(6, "0");
    const pending = { email, origin, expiresAt: now() + recoveryLifetime,
      digest: codeDigest(session.id, kind, code).toString("hex") };
    if (!await state.saveChallenge(session.id, kind, pending, recoveryLifetime)) {
      throw requestError(401, "Your session ended. Sign in again.");
    }
    try {
      await sendRecoveryCode(email, code, kind);
    } catch {
      throw requestError(503, "Could not send the recovery code. Try again later.");
    }
    context.body = { sent: true };
  }

  async function redeemRecoveryCode(state, session, origin, kind, code) {
    const pending = await state.consumeChallenge(session.id, kind);
    if (!freshAtOrigin(pending, origin) || typeof code !== "string" || !/^\d{6}$/.test(code) ||
      !timingSafeEqual(codeDigest(session.id, kind, code), Buffer.from(pending.digest, "hex"))) {
      throw requestError(403, "The code was incorrect, expired, or already used. Request a new code.");
    }
    return pending;
  }

  return async (context, next) => {
    let path;
    try {
      path = decodeURIComponent(context.path);
    } catch {
      context.status = 400;
      return;
    }
    // The dev server can serve hidden files, including sources referenced by inline module requests.
    const inlineSources = new URLSearchParams(context.querystring).getAll("source");
    if ([path, ...inlineSources].some(value => value.toLowerCase().split(/[/\\]/).some(part =>
      part === privateDirectory || part === ".vercel" || part === ".env" || part.startsWith(".env.")))) {
      context.status = 404;
      return;
    }

    if (!path.startsWith(pathPrefix + "/")) return next();
    context.type = "application/json";
    context.set("Cache-Control", "no-store");
    const route = path.slice(pathPrefix.length);
    const methods = Object.hasOwn(routes, route) ? routes[route] : undefined;
    const socket = context.req && context.req.socket;
    // The local fallback uses the actual listening port and a fixed hostname.
    const secure = configuredOrigin ? configuredOrigin.startsWith("https:") : !!(socket && socket.encrypted);
    const port = (socket && socket.localPort) || 8000;
    const origin = configuredOrigin || new URL(`${secure ? "https" : "http"}://localhost:${port}`).origin;

    try {
      if (!methods) throw requestError(404, "Demo endpoint not found.");
      if (!methods.includes(context.method)) {
        context.set("Allow", methods.join(", "));
        throw requestError(405, "Method not allowed.");
      }
      if (context.method !== "GET" && context.get("origin") !== origin) {
        throw requestError(403, "This request must come from the demo page.");
      }

      const cookieOptions = {
        signed: false, httpOnly: true, sameSite: "strict", path: pathPrefix, secure,
      };
      const session = readToken(context, cookieName, cookieOptions);
      const address = clientAddress(context) || "unknown";
      if (route === "/signup") {
        await rateLimit(context, "signup", address, 8);
        const { username: submittedUsername, password } = await readJSON(context);
        const username = normalizeUsername(submittedUsername);
        if (!usernamePattern.test(username)) {
          throw requestError(400, "Use 3 to 32 letters, numbers, hyphens, or underscores. Start with a letter or number.");
        }
        const passwordLength = typeof password === "string" ? [...password].length : 0;
        if (passwordLength < minimumPasswordLength || passwordLength > maximumPasswordLength || !password.trim()) {
          throw requestError(400, `Use a password of ${minimumPasswordLength} to ${maximumPasswordLength} characters.`);
        }
        const state = stateFor(username);
        if (await state.password()) {
          throw requestError(409, "That username is already taken.");
        }
        const salt = randomBytes(16).toString("base64url");
        const hash = (await derivePassword(password, salt, 32)).toString("base64url");
        if (!await state.createAccount({ salt, hash })) {
          throw requestError(409, "That username is already taken.");
        }
        await signIn(context, username, state, session, cookieOptions, await state.generation());
        context.status = 201;
        return;
      }
      if (route === "/session") {
        if (context.method === "GET") {
          const state = session && stateFor(session.username);
          const active = state && await state.hasSession(session.id);
          context.body = { account: active ? await accountSummary(session.username, state) : null };
        } else if (context.method === "DELETE") {
          await deleteSession(session);
          context.cookies.set(cookieName, null, cookieOptions);
          context.body = { account: null };
        } else {
          await rateLimit(context, "password-ip", address, 30);
          const { username: submittedUsername, password } = await readJSON(context);
          const username = normalizeUsername(submittedUsername);
          const state = usernamePattern.test(username) && stateFor(username);
          await rateLimit(context, "password-account", state ? username : "", 12);
          const generation = state && await state.generation();
          if (!await verifyPassword(state, password)) {
            throw requestError(401, "Username or password was incorrect.");
          }
          await signIn(context, username, state, session, cookieOptions, generation);
        }
        return;
      }
      if (route.startsWith("/passkey-sign-in")) {
        await signInWithPasskey(context, route, origin, session, cookieOptions, address);
        return;
      }

      const state = session && stateFor(session.username);
      if (!state || !await state.hasSession(session.id)) {
        throw requestError(401, "Your session expired. Sign in again.");
      }
      const { username, id: token } = session;
      if (route.startsWith('/settings/')) {
        await rateLimit(context, 'settings', username, 12);
        const body = await readJSON(context);
        if (!/^[a-f0-9]{64}$/.test(body.payloadHash || '')) throw requestError(400, 'Invalid settings confirmation.');
        const account = await state.account();
        if (route === '/settings/options') {
          if (!account.passkeys.length) throw requestError(403, 'Add a passkey to this account first.');
          const options = await authenticationOptions(account.passkeys);
          if (!await state.saveChallenge(token, 'settings', { challenge: options.challenge, payloadHash: body.payloadHash, origin, expiresAt: now() + challengeLifetime }, challengeLifetime)) throw requestError(401, 'Your session ended.');
          context.body = options;
        } else {
          const pending = await state.consumeChallenge(token, 'settings');
          const proof = freshAtOrigin(pending, origin) && pending.payloadHash === body.payloadHash && body.assertion && await verifyAssertion(account, origin, pending, body.assertion, false);
          if (!proof || !await state.updateCounter(proof, proof.nextCounter)) throw requestError(403, 'Could not verify the passkey for these changes. Try again.');
          context.body = { verified: true, payloadHash: body.payloadHash, username };
        }
        return;
      }
      if (context.method === "PATCH") {
        const { credentialId, name } = await readJSON(context);
        const trimmedName = typeof name === "string" ? name.trim() : "";
        if (typeof credentialId !== "string" || !credentialId) {
          throw requestError(400, "Send the credential ID of the passkey to rename.");
        }
        if (!trimmedName || trimmedName.length > 80) {
          throw requestError(400, "Enter a passkey name between 1 and 80 characters.");
        }
        const renamed = await state.renamePasskey(token, credentialId, trimmedName);
        if (renamed === "expired") throw requestError(401, "Your session ended. Sign in again.");
        if (renamed === "missing") throw requestError(404, "This passkey isn't enrolled for this account.");
        context.body = { account: await accountSummary(username, state) };
        return;
      }
      if (route.startsWith("/recovery/")) {
        if (!sendRecoveryCode) throw requestError(503, "Recovery email is unavailable.");
        if (route === "/recovery/email") {
          const body = await readJSON(context);
          const email = readRecoveryAddress(body.email);
          if (await state.recoveryEmail()) throw requestError(409, "A recovery email is already verified.");
          const account = await state.account();
          const { proof } = await verifyChange(context, state, session, account, origin, "recovery-email", { ...body, email });
          if (proof && !await state.updateCounter(proof, proof.nextCounter)) {
            throw requestError(409, "The verifying passkey changed. Try again.");
          }
          await issueRecoveryCode(context, state, session, origin, address, "recovery-email", email);
          return;
        }
        if (route === "/recovery/email/verify") {
          const { code } = await readJSON(context);
          const { email } = await redeemRecoveryCode(state, session, origin, "recovery-email", code);
          const saved = await state.setRecoveryEmail(token, email);
          if (saved === "expired") throw requestError(401, "Your session ended. Sign in again.");
          if (saved !== "saved") throw requestError(409, "A recovery email is already verified.");
          context.body = { account: await accountSummary(username, state) };
          return;
        }
        if (route === "/recovery/passkey") {
          const { password } = await readJSON(context);
          await rateLimit(context, "confirmation", username, 12);
          if (!await verifyPassword(state, password)) throw requestError(403, "Your password was incorrect.");
          const email = await state.recoveryEmail();
          if (!email) throw requestError(403, "Set up a verified recovery email first.");
          await issueRecoveryCode(context, state, session, origin, address, "recover-passkey", email);
          return;
        }
      }

      if (route === "/passkeys/verification/options") {
        const { action, credentialId, email: submittedEmail } = await readJSON(context);
        const email = action === "recovery-email" ? readRecoveryAddress(submittedEmail) : undefined;
        if (email && !sendRecoveryCode) throw requestError(503, "Recovery email is unavailable.");
        const { passkeys } = await state.account();
        if (verificationRule(action, credentialId, passkeys) === "password") {
          throw requestError(403, "Confirm your password to continue.");
        }
        const options = await authenticationOptions(passkeys);
        const pending = { challenge: options.challenge, action, credentialId, email, origin,
          expiresAt: now() + challengeLifetime };
        if (!await state.saveChallenge(token, "verification", pending, challengeLifetime)) {
          throw requestError(401, "Your session ended. Sign in again.");
        }
        context.body = options;
        return;
      }

      if (context.method === "DELETE") {
        const body = await readJSON(context);
        const account = await state.account();
        const { expiresAt, proof } = await verifyChange(context, state, session, account, origin, "remove", body);
        const replacement = createToken(username);
        if (expiresAt <= now()) throw requestError(403, "Verification expired. Try again.");
        const removed = await state.removePasskey(token, body.credentialId, proof, replacement.id, sessionLifetime);
        if (removed === "expired") throw requestError(401, "Your session ended. Sign in again.");
        if (removed === "changed") throw requestError(409, "The verifying passkey changed. Try again.");
        if (removed === "missing") throw requestError(404, "This passkey isn't enrolled for this account.");
        setSessionCookie(context, replacement, cookieOptions);
        context.body = { account: await accountSummary(username, state) };
        return;
      }

      if (route === "/passkeys/options" || route === "/recovery/passkey/options") {
        const body = await readJSON(context);
        const account = await state.account();
        const { expiresAt, proof } = route === "/passkeys/options"
          ? await verifyChange(context, state, session, account, origin, "add", body)
          : await redeemRecoveryCode(state, session, origin, "recover-passkey", body.code);
        const enrollmentExpiry = Math.min(expiresAt, now() + challengeLifetime);
        const { userHandle, passkeys } = account;
        const options = await generateRegistrationOptions({
          rpID,
          rpName: "HAXCMS Passkey Demo",
          userID: Buffer.from(userHandle, "base64url"),
          userName: username,
          timeout: challengeLifetime,
          attestationType: "none",
          authenticatorSelection: { residentKey: "required", userVerification: "required" },
          excludeCredentials: passkeys.map(passkey => ({
            id: passkey.credentialId,
            transports: passkey.transports,
          })),
        });
        const lifetime = enrollmentExpiry - now();
        if (lifetime <= 0) throw requestError(403, "Verification expired. Try again.");
        const registration = { challenge: options.challenge, origin, expiresAt: enrollmentExpiry, proof };
        if (!await state.saveChallenge(token, "registration", registration, lifetime)) {
          throw requestError(401, "Your session ended. Sign in again.");
        }
        context.body = options;
        return;
      }

      const registration = await state.consumeChallenge(token, "registration");
      if (!freshAtOrigin(registration, origin)) {
        throw requestError(400, "The passkey request expired or was already used. Try again.");
      }

      const response = await readJSON(context);
      if (registration.expiresAt <= now()) {
        throw requestError(400, "The passkey request expired. Try again.");
      }
      let result;
      try {
        result = await verifyRegistrationResponse({
          response,
          expectedChallenge: registration.challenge,
          expectedOrigin: origin,
          expectedRPID: rpID,
          requireUserVerification: true,
        });
      } catch {
        throw requestError(400, "Could not verify the passkey. Try again.");
      }
      if (!result.verified) throw requestError(400, "Could not verify the passkey. Try again.");

      const { credential } = result.registrationInfo;
      const replacement = createToken(username);
      if (registration.expiresAt <= now()) throw requestError(400, "The passkey request expired. Try again.");
      const saved = await state.addPasskey(token, {
        credentialId: credential.id,
        publicKeyCose: Buffer.from(credential.publicKey).toString("base64url"),
        counter: credential.counter,
        transports: credential.transports || [],
        createdAt: new Date(now()).toISOString(),
      }, registration.proof, replacement.id, sessionLifetime);
      if (saved === "expired") throw requestError(401, "Your session ended. Sign in again.");
      if (saved === "changed") throw requestError(409, "The verifying passkey changed. Try again.");
      if (saved === "duplicate") throw requestError(409, "This passkey is already enrolled.");
      setSessionCookie(context, replacement, cookieOptions);
      context.status = 201;
      context.body = { account: await accountSummary(username, state) };
    } catch (error) {
      if (!error.status) context.app.emit("error", error, context);
      context.status = error.status || 500;
      context.body = { message: error.status ? error.message : "Unable to complete the request." };
    }
  };
}

