export function publicSiteOrigin(configuredUrl?: string) {
  const value = configuredUrl?.trim();
  if (!value) return undefined;

  const url = new URL(value);
  const local = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
  if (
    (url.protocol !== "https:" && !(local && url.protocol === "http:")) ||
    url.username ||
    url.password ||
    url.pathname !== "/" ||
    url.search ||
    url.hash
  ) {
    throw new Error("VITE_SITE_URL must be an HTTPS site origin or a local development origin.");
  }
  return url.origin;
}

export function requirePublicSiteOrigin(configuredUrl?: string) {
  const origin = publicSiteOrigin(configuredUrl);
  if (!origin) throw new Error("VITE_SITE_URL must be configured.");
  return origin;
}
