// scopes is absent for a token whose granted scopes are unknown.
type CachedToken = { accessToken: string; expiresAt: number; scopes?: string[] };

const tokens = new Map<string, CachedToken>();
const MAX_TOKEN_LIFETIME_MS = 60 * 60 * 1000;
const DEFAULT_TOKEN_LIFETIME_MS = 60 * 60 * 1000;
const STORAGE_PREFIX = 'meetagain:google-calendar-token:';
// Legacy tokens were issued before the import requested read-only event access.
const TOKEN_CACHE_VERSION = 2;

// sessionStorage survives a page reload but is cleared when the tab session ends.
// Native runtimes keep the in-memory cache only; no unencrypted persistent storage is used.
function sessionStore(): Storage | null {
  try {
    return typeof globalThis.sessionStorage === 'undefined' ? null : globalThis.sessionStorage;
  } catch {
    return null;
  }
}

function storageKey(uid: string) {
  return `${STORAGE_PREFIX}${encodeURIComponent(uid)}`;
}

export function rememberGoogleCalendarToken(uid: string, accessToken: string, expiresInSeconds?: number, now = Date.now(), scopes?: readonly string[]) {
  if (!uid || !accessToken) return;
  const requestedLifetime = Number.isFinite(expiresInSeconds) && (expiresInSeconds as number) > 0
    ? (expiresInSeconds as number) * 1000
    : DEFAULT_TOKEN_LIFETIME_MS;
  const cached: CachedToken = { accessToken, expiresAt: now + Math.min(requestedLifetime, MAX_TOKEN_LIFETIME_MS) };
  if (scopes) cached.scopes = [...scopes];
  tokens.set(uid, cached);
  try {
    sessionStore()?.setItem(storageKey(uid), JSON.stringify({ ...cached, version: TOKEN_CACHE_VERSION }));
  } catch { /* Storage may be unavailable or full. */ }
}

// With requiredScopes, a token missing one of them (or with unknown scopes) is not returned, so the
// caller asks Google again. The token stays cached for imports that need fewer scopes.
export function getGoogleCalendarToken(uid: string, now = Date.now(), requiredScopes: readonly string[] = []): string | null {
  let cached = tokens.get(uid);
  if (!cached) {
    try {
      const raw = sessionStore()?.getItem(storageKey(uid));
      if (raw) {
        const parsed: unknown = JSON.parse(raw);
        if (parsed && typeof parsed === 'object' && 'accessToken' in parsed && 'expiresAt' in parsed
          && 'version' in parsed && parsed.version === TOKEN_CACHE_VERSION
          && typeof parsed.accessToken === 'string' && parsed.accessToken
          && typeof parsed.expiresAt === 'number' && Number.isFinite(parsed.expiresAt)) {
          cached = { accessToken: parsed.accessToken, expiresAt: parsed.expiresAt };
          if ('scopes' in parsed && Array.isArray(parsed.scopes) && parsed.scopes.every((scope) => typeof scope === 'string')) {
            cached.scopes = parsed.scopes as string[];
          }
          tokens.set(uid, cached);
        } else {
          sessionStore()?.removeItem(storageKey(uid));
        }
      }
    } catch {
      try { sessionStore()?.removeItem(storageKey(uid)); } catch { /* Ignore unavailable storage. */ }
    }
  }
  if (!cached) return null;
  if (cached.expiresAt <= now) {
    tokens.delete(uid);
    try { sessionStore()?.removeItem(storageKey(uid)); } catch { /* Ignore unavailable storage. */ }
    return null;
  }
  const granted = cached.scopes;
  if (requiredScopes.length && !requiredScopes.every((scope) => granted?.includes(scope))) return null;
  return cached.accessToken;
}

export function clearGoogleCalendarToken(uid: string) {
  tokens.delete(uid);
  try { sessionStore()?.removeItem(storageKey(uid)); } catch { /* Ignore unavailable storage. */ }
}

export function clearAllGoogleCalendarTokens() {
  tokens.clear();
  try {
    const storage = sessionStore();
    if (storage) for (let index = storage.length - 1; index >= 0; index--) {
      const key = storage.key(index);
      if (key?.startsWith(STORAGE_PREFIX)) storage.removeItem(key);
    }
  } catch { /* Ignore unavailable storage. */ }
}
