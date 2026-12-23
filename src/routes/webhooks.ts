import type { DatabaseSync } from 'node:sqlite';
import { Router, type Request, type Response } from 'express';
import type { AppConfig } from '../config.js';
import type { CheckoutSessionRecord } from '../db.js';
import type { SessionEventBus } from '../events.js';
import { updateSessionStatusIfChanged } from '../services/sessionService.js';
import type { SwipeWebhookEvent } from '../swipe/types.js';
import {
  HEADER_WEBHOOK_ID,
  HEADER_WEBHOOK_SIGNATURE,
  HEADER_WEBHOOK_TIMESTAMP,
  verifyWebhookSignature,
} from '../webhooks/signature.js';

export function createSwipeWebhookRouter(
  db: DatabaseSync,
  config: AppConfig,
  eventBus: SessionEventBus,
): Router {
  const router = Router();

  // Receives all Swipe webhooks on a single URL: POST /webhooks/swipe
  // Note: server mounts express.raw({ type: 'application/json' }) before this handler.
  router.post('/swipe', async (req: Request, res: Response) => {
    const rawBody = Buffer.isBuffer(req.body)
      ? req.body
      : Buffer.from(typeof req.body === 'string' ? req.body : JSON.stringify(req.body ?? {}), 'utf8');

    const id = req.header(HEADER_WEBHOOK_ID);
    const ts = req.header(HEADER_WEBHOOK_TIMESTAMP);
    const sig = req.header(HEADER_WEBHOOK_SIGNATURE);

    const verification = verifyWebhookSignature(
      config.swipeWebhookSecret,
      id,
      ts,
      sig,
      rawBody,
    );

    if (!verification.ok) {
      res.status(401).json({ error: verification.error });
      return;
    }

    let event: SwipeWebhookEvent;
    try {
      event = JSON.parse(rawBody.toString('utf8')) as SwipeWebhookEvent;
    } catch {
      res.status(400).json({ error: 'Invalid JSON payload' });
      return;
    }

    const txId = event?.data?.transaction_id;
    const nextStatus = event?.data?.status;

    if (!txId || !nextStatus) {
      res.status(400).json({ error: 'Missing data.transaction_id or data.status' });
      return;
    }

    const session = db
      .prepare('SELECT * FROM checkout_sessions WHERE swipe_payment_id = ?')
      .get(txId) as unknown as CheckoutSessionRecord | undefined;

    if (!session) {
      // Acknowledge unknown transactions with 200 so Swipe doesn't retry forever
      res.status(200).json({ received: true, matched: false });
      return;
    }

    const result = await updateSessionStatusIfChanged(db, eventBus, session, nextStatus);

    res.status(200).json({
      received: true,
      matched: true,
      session_id: result.session.id,
      status: result.session.status,
      changed: result.changed,
    });
  });

  return router;
}
