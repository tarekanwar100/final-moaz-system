// Pure helper: no config import, so tests can call it without environment variables.
// TRUST_PROXY_HOPS is only the number of reverse proxies that are trusted to set X-Forwarded-For.
// With exactly one real proxy in front of the API, a count of 2 or 3 trusts a hop that is not a proxy,
// so a client can send its own X-Forwarded-For entry and pick its own rate-limit bucket.
// The value itself is never changed here; the warning only makes the risk visible at startup.
// Plain JavaScript (not .ts) so it loads on every supported Node version without type stripping.
export function trustProxyWarning(hops) {
  if (hops === 2 || hops === 3) {
    return `TRUST_PROXY_HOPS=${hops} trusts more proxy hops than a single reverse proxy adds. ` +
      'With one real proxy in front of this API, a client can spoof X-Forwarded-For and choose its own ' +
      'rate-limit bucket (login and bootstrap throttling). Use TRUST_PROXY_HOPS=1 when one proxy is in front of the API, ' +
      'and keep 0 when the API is served directly.';
  }
  return null;
}
