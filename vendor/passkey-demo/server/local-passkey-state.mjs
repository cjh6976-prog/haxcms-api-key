import { fileURLToPath } from "node:url";
import { openPasskeyStore, privateDirectory } from "./passkey-store.mjs";

export function createLocalPasskeyStateFactory({ directory, now = Date.now } = {}) {
  const path = directory || fileURLToPath(new URL(`../${privateDirectory}/`, import.meta.url));
  const store = openPasskeyStore(path);
  const sessions = new Map();
  const generations = new Map();
  const signInChallenges = new Map();

  return accountId => {
    const key = digest => `${accountId}.${digest}`;
    const generation = () => generations.get(accountId) || "0";

    function currentSession(digest) {
      const session = sessions.get(key(digest));
      if (session && session.expiresAt > now() && session.generation === generation()) return session;
      sessions.delete(key(digest));
      return undefined;
    }

    function createSession(digest, lifetime, expectedGeneration) {
      if (expectedGeneration !== generation()) return false;
      for (const [id, session] of sessions) {
        if (session.expiresAt <= now()) sessions.delete(id);
      }
      sessions.set(key(digest), { expiresAt: now() + lifetime, generation: expectedGeneration });
      return true;
    }

    function rotateSession(digest, replacement, lifetime) {
      generations.set(accountId, String(Number(generation()) + 1));
      sessions.delete(key(digest));
      createSession(replacement, lifetime, generation());
    }

    return {
      generation,
      password() {
        const account = store.account(accountId);
        return account && account.password;
      },
      createAccount: password => store.createAccount(accountId, password),
      account: () => store.account(accountId),
      recoveryEmail: () => store.account(accountId).recoveryEmail,
      setRecoveryEmail(digest, email) {
        if (!currentSession(digest)) return "expired";
        return store.setRecoveryEmail(accountId, email) ? "saved" : "exists";
      },
      saveSignInChallenge(digest, challenge) {
        for (const [id, pending] of signInChallenges) {
          if (pending.expiresAt <= now()) signInChallenges.delete(id);
        }
        signInChallenges.set(key(digest), challenge);
      },
      consumeSignInChallenge(digest) {
        const challenge = signInChallenges.get(key(digest));
        signInChallenges.delete(key(digest));
        return challenge;
      },
      updateCounter: (credential, counter) => store.updateCounter(accountId, credential, counter),
      hasSession: digest => !!currentSession(digest),
      createSession,
      deleteSession: digest => sessions.delete(key(digest)),
      saveChallenge(digest, kind, challenge) {
        const session = currentSession(digest);
        if (!session) return false;
        session[kind] = challenge;
        return true;
      },
      consumeChallenge(digest, kind) {
        const session = currentSession(digest);
        if (!session) return undefined;
        const challenge = session[kind];
        delete session[kind];
        return challenge;
      },
      addPasskey(digest, passkey, proof, replacement, lifetime) {
        if (!currentSession(digest)) return "expired";
        const saved = store.add(accountId, passkey, proof);
        if (saved === "saved") rotateSession(digest, replacement, lifetime);
        return saved;
      },
      renamePasskey(digest, credentialId, name) {
        if (!currentSession(digest)) return "expired";
        return store.rename(accountId, credentialId, name) ? "renamed" : "missing";
      },
      removePasskey(digest, credentialId, proof, replacement, lifetime) {
        if (!currentSession(digest)) return "expired";
        const removed = store.remove(accountId, credentialId, proof);
        if (removed === "removed") rotateSession(digest, replacement, lifetime);
        return removed;
      },
    };
  };
}

