const isLocalHost = (host) => host === "localhost" || /^(127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(host);

export function resolveBackendUrl(configured, hostname, development) {
  const url = new URL(configured);
  if (development && url.protocol === "http:" && isLocalHost(url.hostname) && isLocalHost(hostname)) {
    url.hostname = hostname;
  }
  return url.href.replace(/\/$/, "");
}
