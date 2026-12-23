import crypto from 'node:crypto';

export function hashApiKey(rawKey: string): string {
  return crypto.createHash('sha256').update(rawKey, 'utf8').digest('hex');
}

export function generateApiKey(prefix = 'bf_live_'): string {
  return `${prefix}${crypto.randomBytes(24).toString('hex')}`;
}

export function generateWebhookSecret(): string {
  return `whsec_${crypto.randomBytes(24).toString('hex')}`;
}

export function timingSafeEqualStr(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

/**
 * Validates that targetUrl is a safe http/https URL whose origin matches
 * at least one allowed origin pattern (e.g. "https://*.boliflow.com",
 * "https://crm.boliflow.com", or "http://localhost:3001").
 */
export function isReturnUrlAllowed(targetUrl: string, allowedPatterns: string[]): boolean {
  let parsed: URL;
  try {
    parsed = new URL(targetUrl);
  } catch {
    return false;
  }

  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    return false;
  }
  if (
    parsed.protocol === 'http:' &&
    parsed.hostname !== 'localhost' &&
    parsed.hostname !== '127.0.0.1'
  ) {
    return false;
  }

  for (const pattern of allowedPatterns) {
    if (pattern === '*') return true;

    let patUrl: URL;
    try {
      // Replace wildcard subdomain temporarily so URL() can parse it
      const normalized = pattern.replace('://*.', '://wildcard-sub.');
      patUrl = new URL(normalized);
    } catch {
      continue;
    }

    if (patUrl.protocol !== parsed.protocol) continue;
    if (patUrl.port !== parsed.port) continue;

    if (pattern.includes('://*.')) {
      const rootDomain = patUrl.hostname.replace(/^wildcard-sub\./, '');
      if (
        parsed.hostname === rootDomain ||
        parsed.hostname.endsWith(`.${rootDomain}`)
      ) {
        return true;
      }
    } else if (patUrl.hostname === parsed.hostname) {
      return true;
    }
  }

  return false;
}

export function appendRedirectParams(
  baseUrl: string,
  params: Record<string, string | null | undefined>,
): string {
  const url = new URL(baseUrl);
  for (const [k, v] of Object.entries(params)) {
    if (v !== undefined && v !== null && v !== '') {
      url.searchParams.set(k, v);
    }
  }
  return url.toString();
}
