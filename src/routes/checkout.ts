import crypto from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { Router, type Request, type Response, type NextFunction } from 'express';
import type { AppConfig } from '../config.js';
import type {
  CheckoutSessionRecord,
  Currency,
  PaymentType,
  SaasAppRecord,
} from '../db.js';
import type { SessionEventBus } from '../events.js';
import { hashApiKey, isReturnUrlAllowed } from '../security.js';
import { updateSessionStatusIfChanged } from '../services/sessionService.js';
import type { SwipeClient } from '../swipe/types.js';

interface AuthenticatedRequest extends Request {
  saasApp?: SaasAppRecord;
}

function serializeSession(session: CheckoutSessionRecord, baseUrl: string) {
  let metadata: unknown = null;
  if (session.metadata) {
    try {
      metadata = JSON.parse(session.metadata);
    } catch {
      metadata = session.metadata;
    }
  }

  return {
    session_id: session.id,
    checkout_url: `${baseUrl}/pay/${session.id}`,
    swipe_payment_id: session.swipe_payment_id,
    short_code: session.swipe_short_code,
    reference: session.swipe_reference,
    amount: session.amount,
    currency: session.currency,
    type: session.payment_type,
    description: session.description,
    qr_data: session.qr_data,
    payment_url: session.payment_url,
    status: session.status,
    external_order_id: session.external_order_id,
    return_url: session.return_url,
    cancel_url: session.cancel_url,
    metadata,
    paid_at: session.paid_at,
    created_at: session.created_at,
    updated_at: session.updated_at,
  };
}

export function createCheckoutRouter(
  db: DatabaseSync,
  config: AppConfig,
  swipeClient: SwipeClient,
  eventBus: SessionEventBus,
): Router {
  const router = Router();

  // Authenticate SaaS app via Authorization: Bearer <api_key>
  router.use((req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    const auth = req.header('authorization') ?? '';
    const match = auth.match(/^Bearer\s+(.+)$/i);
    if (!match) {
      res.status(401).json({ error: 'Missing Authorization: Bearer <api_key> header' });
      return;
    }

    const keyHash = hashApiKey(match[1].trim());
    const app = db
      .prepare('SELECT * FROM apps WHERE api_key_hash = ? AND active = 1')
      .get(keyHash) as unknown as SaasAppRecord | undefined;

    if (!app) {
      res.status(401).json({ error: 'Invalid or inactive API key' });
      return;
    }

    req.saasApp = app;
    next();
  });

  // Create a new checkout session
  router.post('/sessions', async (req: AuthenticatedRequest, res: Response) => {
    const app = req.saasApp!;
    const {
      amount,
      currency = 'MVR',
      type = 'QR',
      description,
      recipient_vpa,
      external_order_id,
      return_url,
      cancel_url,
      metadata,
    } = req.body ?? {};

    if (typeof amount !== 'number' || !Number.isFinite(amount) || amount <= 0) {
      res.status(400).json({ error: 'amount must be a positive number' });
      return;
    }

    if (currency !== 'MVR' && currency !== 'USD') {
      res.status(400).json({ error: 'currency must be MVR or USD' });
      return;
    }

    if (type !== 'QR' && type !== 'LINK' && type !== 'CONTACT') {
      res.status(400).json({ error: 'type must be QR, LINK, or CONTACT' });
      return;
    }

    if (!return_url || typeof return_url !== 'string') {
      res.status(400).json({ error: 'return_url is required' });
      return;
    }

    const allowedOrigins = JSON.parse(app.allowed_return_origins) as string[];
    if (!isReturnUrlAllowed(return_url, allowedOrigins)) {
      res.status(400).json({ error: 'return_url origin is not in allowed_return_origins' });
      return;
    }

    if (cancel_url !== undefined && cancel_url !== null) {
      if (typeof cancel_url !== 'string' || !isReturnUrlAllowed(cancel_url, allowedOrigins)) {
        res.status(400).json({ error: 'cancel_url origin is not in allowed_return_origins' });
        return;
      }
    }

    try {
      const swipePayment = await swipeClient.createPayment({
        amount,
        currency: currency as Currency,
        type: type as PaymentType,
        description: typeof description === 'string' ? description : undefined,
        recipient_vpa: typeof recipient_vpa === 'string' ? recipient_vpa : undefined,
      });

      const sessionId = `chk_${crypto.randomUUID().replace(/-/g, '')}`;
      const now = new Date().toISOString();

      db.prepare(`
        INSERT INTO checkout_sessions (
          id, app_id, swipe_payment_id, swipe_short_code, swipe_reference,
          amount, currency, payment_type, description, qr_data, payment_url,
          status, external_order_id, return_url, cancel_url, metadata,
          created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        sessionId,
        app.id,
        swipePayment.id,
        swipePayment.short_code ?? null,
        swipePayment.reference ?? null,
        swipePayment.amount,
        swipePayment.currency,
        type,
        typeof description === 'string' ? description : null,
        swipePayment.qr_data ?? null,
        swipePayment.payment_url ?? null,
        swipePayment.status,
        typeof external_order_id === 'string' ? external_order_id : null,
        return_url,
        typeof cancel_url === 'string' ? cancel_url : null,
        metadata !== undefined ? JSON.stringify(metadata) : null,
        now,
        now,
      );

      const created = db
        .prepare('SELECT * FROM checkout_sessions WHERE id = ?')
        .get(sessionId) as unknown as CheckoutSessionRecord;

      res.status(201).json(serializeSession(created, config.baseUrl));
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      res.status(502).json({ error: `Failed to create Swipe payment: ${message}` });
    }
  });

  // Get checkout session status (optionally ?sync=true to poll Swipe directly)
  router.get('/sessions/:sessionId', async (req: AuthenticatedRequest, res: Response) => {
    const app = req.saasApp!;
    const sessionId = String(req.params.sessionId);
    let session = db
      .prepare('SELECT * FROM checkout_sessions WHERE id = ? AND app_id = ?')
      .get(sessionId, app.id) as unknown as CheckoutSessionRecord | undefined;

    if (!session) {
      res.status(404).json({ error: 'Checkout session not found' });
      return;
    }

    if (
      req.query.sync === 'true' &&
      session.status === 'PENDING' &&
      session.swipe_payment_id
    ) {
      try {
        const swipeStatus = await swipeClient.getPaymentStatus(session.swipe_payment_id);
        const result = await updateSessionStatusIfChanged(
          db,
          eventBus,
          session,
          swipeStatus.status,
        );
        session = result.session;
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        res.status(502).json({ error: `Failed to sync with Swipe: ${message}` });
        return;
      }
    }

    res.json(serializeSession(session, config.baseUrl));
  });

  return router;
}
