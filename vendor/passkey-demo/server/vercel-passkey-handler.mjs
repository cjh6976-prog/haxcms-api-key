import { isIP } from "node:net";
import { apiPath, createPasskeyApi } from "./passkey-api.mjs";
import { createRedisPasskeyState, createRedisRateLimiter } from "./redis-passkey-state.mjs";
import { createRecoveryMailer } from "./recovery-mail.mjs";
import { parseOrigin, relyingPartyID } from "./webauthn-config.mjs";

const routes = {
  session: "/session", signup: "/signup", options: "/passkeys/options", register: "/passkeys",
  "verify-options": "/passkeys/verification/options",
  "recovery-email": "/recovery/email", "recovery-email-verify": "/recovery/email/verify",
  "recovery-passkey": "/recovery/passkey", "recovery-passkey-options": "/recovery/passkey/options",
  "sign-in-options": "/passkey-sign-in/options", "sign-in": "/passkey-sign-in",
};

function configuredOrigins(env) {
  const urls = env.PASSKEY_ORIGIN !== undefined
    ? [env.PASSKEY_ORIGIN]
    : [env.VERCEL_URL, env.VERCEL_BRANCH_URL,
      env.VERCEL_ENV === "production" && env.VERCEL_PROJECT_PRODUCTION_URL]
      .filter(Boolean).map(host => "https://" + host);
  return new Map(urls.map(url => parseOrigin(url)).filter(Boolean)
    .map(origin => [origin.origin, relyingPartyID(origin, env.PASSKEY_RP_ID)]));
}

export function createVercelPasskeyHandler(env, fetchImpl = globalThis.fetch) {
  const origins = configuredOrigins(env);
  const validWebAuthnConfig = origins.size && [...origins.values()].every(Boolean) &&
    (env.PASSKEY_RP_ID === undefined || env.PASSKEY_ORIGIN !== undefined);
  const upstashConfigured = env.UPSTASH_REDIS_REST_URL && env.UPSTASH_REDIS_REST_TOKEN;
  const redisURL = parseOrigin(upstashConfigured ? env.UPSTASH_REDIS_REST_URL : env.KV_REST_API_URL);
  const redisToken = upstashConfigured ? env.UPSTASH_REDIS_REST_TOKEN : env.KV_REST_API_TOKEN;
  const handlers = new Map();
  const recoveryMailer = createRecoveryMailer(env, fetchImpl);

  return async request => {
    const url = new URL(request.url);
    const headers = new Headers({ "Cache-Control": "no-store" });
    const json = (body, status) => Response.json(body, { status, headers });

    if (!validWebAuthnConfig || !redisURL || !redisToken) {
      return json({ message: "The hosted demo needs valid Redis and WebAuthn configuration." }, 503);
    }
    if (!origins.has(url.origin)) {
      return json({ message: "Open the demo on its configured HTTPS origin." }, 403);
    }
    let path = url.pathname;
    if (path === "/api/passkeys") {
      const route = url.searchParams.get("route");
      if (!Object.hasOwn(routes, route)) return json({ message: "Demo endpoint not found." }, 404);
      path = apiPath + routes[route];
    }

    if (!handlers.has(url.origin)) {
      handlers.set(url.origin, createPasskeyApi({
        ...recoveryMailer,
        origin: url.origin,
        rpID: origins.get(url.origin),
        clientAddress: context => {
          const address = context.get("x-vercel-forwarded-for");
          return address && isIP(address) ? address : undefined;
        },
        limitAttempt: createRedisRateLimiter({
          url: redisURL.origin, token: redisToken, hostname: url.hostname, fetchImpl,
        }),
        createState: accountId =>
          createRedisPasskeyState({ url: redisURL.origin, token: redisToken, hostname: url.hostname, accountId, fetchImpl }),
      }));
    }
    const cookie = request.headers.get("cookie") || "";
    const context = {
      path,
      method: request.method,
      req: request.body,
      get: name => request.headers.get(name),
      set: (name, value) => headers.set(name, value),
      is: type => (request.headers.get("content-type") || "").split(";")[0].trim() === type,
      cookies: {
        get(name) {
          const pair = cookie.split(";").map(item => item.trim())
            .find(item => item.startsWith(name + "="));
          return pair && pair.slice(name.length + 1);
        },
        set: (name, value, options) => {
          const maxAge = value ? options.maxAge / 1000 : 0;
          headers.append("Set-Cookie", `${name}=${value || ""}; Path=${options.path}; Max-Age=${maxAge}; HttpOnly; Secure; SameSite=Strict`);
        },
      },
      app: { emit: (_event, error) => console.error(error.message) },
    };
    await handlers.get(url.origin)(context, () => {});
    return json(context.body || { message: "Demo endpoint not found." }, context.status || (context.body ? 200 : 404));
  };
}

