const defaultSiteOrigin = "https://legacyrx.net";

export function publicSiteOrigin(configuredUrl?: string) {
  const url = new URL(configuredUrl?.trim() || defaultSiteOrigin);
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
