import crypto from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import type { CheckoutSessionRecord, SaasAppRecord } from '../db.js';
import {
  HEADER_WEBHOOK_ID,
  HEADER_WEBHOOK_SIGNATURE,
  HEADER_WEBHOOK_TIMESTAMP,
  signWebhookPayload,
} from './signature.js';

export interface DispatchOptions {
  retryDelaysMs?: number[];
  timeoutMs?: number;
}

const DEFAULT_RETRY_DELAYS_MS = [0, 500, 2000];

function sleep(ms: number): Promise<void> {
  return ms > 0 ? new Promise((resolve) => setTimeout(resolve, ms)) : Promise.resolve();
}

export function buildAppWebhookEvent(session: CheckoutSessionRecord) {
  const statusSuffix = session.status.toLowerCase();
  const eventType = `checkout.session.${statusSuffix}`;

  let parsedMetadata: unknown = null;
  if (session.metadata) {
    try {
      parsedMetadata = JSON.parse(session.metadata);
    } catch {
      parsedMetadata = session.metadata;
    }
  }

  return {
    eventType,
    data: {
      session_id: session.id,
      swipe_payment_id: session.swipe_payment_id,
      swipe_short_code: session.swipe_short_code,
      swipe_reference: session.swipe_reference,
      external_order_id: session.external_order_id,
      status: session.status,
      amount: session.amount,
      currency: session.currency,
      metadata: parsedMetadata,
      paid_at: session.paid_at,
      updated_at: session.updated_at,
    },
  };
}

export async function dispatchAppWebhook(
  db: DatabaseSync,
  session: CheckoutSessionRecord,
  app: SaasAppRecord,
  options: DispatchOptions = {},
): Promise<void> {
  if (!app.webhook_url) {
    return;
  }

  const envelope = buildAppWebhookEvent(session);
  const bodyStr = JSON.stringify(envelope);
  const deliveryId = `dlv_${crypto.randomUUID().replace(/-/g, '')}`;
  const createdAt = new Date().toISOString();

  db.prepare(`
    INSERT INTO webhook_deliveries (
      id, session_id, app_id, event_type, target_url, status, attempts, created_at
    ) VALUES (?, ?, ?, ?, ?, 'PENDING', 0, ?)
  `).run(deliveryId, session.id, app.id, envelope.eventType, app.webhook_url, createdAt);

  const delays = options.retryDelaysMs ?? DEFAULT_RETRY_DELAYS_MS;
  const timeoutMs = options.timeoutMs ?? 10_000;

  let lastStatus: number | null = null;
  let lastError: string | null = null;

  for (let i = 0; i < delays.length; i++) {
    await sleep(delays[i]);

    const msgId = `msg_${crypto.randomUUID().replace(/-/g, '')}`;
    const ts = String(Math.floor(Date.now() / 1000));
    const sig = signWebhookPayload(app.webhook_secret, msgId, ts, bodyStr);

    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), timeoutMs);

      const res = await fetch(app.webhook_url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Webhook-Event-Type': envelope.eventType,
          [HEADER_WEBHOOK_ID]: msgId,
          [HEADER_WEBHOOK_TIMESTAMP]: ts,
          [HEADER_WEBHOOK_SIGNATURE]: sig,
        },
        body: bodyStr,
        signal: controller.signal,
      }).finally(() => clearTimeout(timer));

      lastStatus = res.status;

      if (res.ok) {
        db.prepare(`
          UPDATE webhook_deliveries
          SET status = 'DELIVERED', attempts = ?, last_http_status = ?, last_error = NULL, delivered_at = ?
          WHERE id = ?
        `).run(i + 1, res.status, new Date().toISOString(), deliveryId);
        return;
      }

      lastError = `HTTP ${res.status}`;
    } catch (err) {
      lastError = err instanceof Error ? err.message : String(err);
    }

    db.prepare(`
      UPDATE webhook_deliveries
      SET attempts = ?, last_http_status = ?, last_error = ?
      WHERE id = ?
    `).run(i + 1, lastStatus, lastError, deliveryId);
  }

  db.prepare(`
    UPDATE webhook_deliveries
    SET status = 'FAILED'
    WHERE id = ?
  `).run(deliveryId);
}
