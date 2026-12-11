import { isIP } from "node:net";

export function parseOrigin(value, allowLocalHttp = false) {
  if (!value) return undefined;
  try {
    const url = new URL(value);
    const secure = url.protocol === "https:" ||
      (allowLocalHttp && url.protocol === "http:" && url.hostname === "localhost");
    if (secure && url.href === url.origin + "/") return url;
  } catch {
    return undefined;
  }
}

export function relyingPartyID(origin, value = origin.hostname) {
  const domain = value.toLowerCase();
  const labels = domain.split(".");
  if (domain.length > 253 || isIP(domain) ||
    labels.some(label => !/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label))) {
    return undefined;
  }
  // Browsers enforce the registrable-domain requirement for parent domains.
  if (domain === origin.hostname || (labels.length > 1 && origin.hostname.endsWith("." + domain))) {
    return domain;
  }
}

