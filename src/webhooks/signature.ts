import crypto from 'node:crypto';

export const HEADER_WEBHOOK_ID = 'webhook-id';
export const HEADER_WEBHOOK_TIMESTAMP = 'webhook-timestamp';
export const HEADER_WEBHOOK_SIGNATURE = 'webhook-signature';
export const SIGNING_VERSION = 'v1';
export const MAX_CLOCK_SKEW_SECONDS = 5 * 60;

export function stripSecretPrefix(secret: string): string {
  return secret.startsWith('whsec_') ? secret.slice('whsec_'.length) : secret;
}

export function signWebhookPayload(
  secret: string,
  id: string,
  timestampSeconds: string,
  rawBody: Buffer | string,
): string {
  const key = stripSecretPrefix(secret);
  const hmac = crypto.createHmac('sha256', Buffer.from(key, 'utf8'));
  hmac.update(`${id}.${timestampSeconds}.`);
  hmac.update(typeof rawBody === 'string' ? Buffer.from(rawBody, 'utf8') : rawBody);
  return `${SIGNING_VERSION},${hmac.digest('base64')}`;
}

export interface VerifyWebhookResult {
  ok: boolean;
  error?: string;
}

export function verifyWebhookSignature(
  secret: string,
  id: string | undefined,
  timestampHeader: string | undefined,
  signatureHeader: string | undefined,
  rawBody: Buffer | string,
  nowMs: number = Date.now(),
): VerifyWebhookResult {
  if (!id || !timestampHeader || !signatureHeader) {
    return { ok: false, error: 'Missing required webhook signature headers' };
  }

  const tsSeconds = Number.parseInt(timestampHeader.trim(), 10);
  if (!Number.isFinite(tsSeconds) || String(tsSeconds) !== timestampHeader.trim()) {
    return { ok: false, error: 'Invalid webhook-timestamp header' };
  }

  const nowSeconds = Math.floor(nowMs / 1000);
  if (Math.abs(nowSeconds - tsSeconds) > MAX_CLOCK_SKEW_SECONDS) {
    return { ok: false, error: 'Webhook timestamp outside tolerance window' };
  }

  const expectedFull = signWebhookPayload(secret, id, timestampHeader.trim(), rawBody);
  const expectedSig = expectedFull.slice(`${SIGNING_VERSION},`.length);
  const expectedBuf = Buffer.from(expectedSig, 'utf8');

  for (const part of signatureHeader.split(',')) {
    const trimmed = part.trim();
    const candidate = trimmed.startsWith(`${SIGNING_VERSION},`)
      ? trimmed.slice(`${SIGNING_VERSION},`.length)
      : trimmed;

    // Note: comma-separated list may contain "v1" followed by "<sig>" if split naively,
    // so only compare non-empty base64-like tokens of matching byte length.
    const candidateBuf = Buffer.from(candidate, 'utf8');
    if (
      candidateBuf.length === expectedBuf.length &&
      crypto.timingSafeEqual(candidateBuf, expectedBuf)
    ) {
      return { ok: true };
    }
  }

  return { ok: false, error: 'Invalid webhook signature' };
}
