import type { DatabaseSync } from 'node:sqlite';
import type { CheckoutSessionRecord, PaymentStatus, SaasAppRecord } from '../db.js';
import type { SessionEventBus } from '../events.js';
import { dispatchAppWebhook, type DispatchOptions } from '../webhooks/dispatcher.js';

export interface TransitionResult {
  changed: boolean;
  session: CheckoutSessionRecord;
}

export async function updateSessionStatusIfChanged(
  db: DatabaseSync,
  eventBus: SessionEventBus,
  session: CheckoutSessionRecord,
  nextStatus: PaymentStatus,
  dispatchOptions?: DispatchOptions,
): Promise<TransitionResult> {
  if (session.status === nextStatus) {
    return { changed: false, session };
  }

  // Prevent regressing from a terminal state
  if (session.status !== 'PENDING') {
    return { changed: false, session };
  }

  const now = new Date().toISOString();
  const paidAt = nextStatus === 'COMPLETED' ? (session.paid_at ?? now) : session.paid_at;

  db.prepare(`
    UPDATE checkout_sessions
    SET status = ?, paid_at = ?, updated_at = ?
    WHERE id = ?
  `).run(nextStatus, paidAt, now, session.id);

  const updated = db
    .prepare('SELECT * FROM checkout_sessions WHERE id = ?')
    .get(session.id) as unknown as CheckoutSessionRecord;

  eventBus.publish({
    sessionId: updated.id,
    status: updated.status,
    paidAt: updated.paid_at,
  });

  const app = db
    .prepare('SELECT * FROM apps WHERE id = ?')
    .get(updated.app_id) as unknown as SaasAppRecord | undefined;

  if (app) {
    await dispatchAppWebhook(db, updated, app, dispatchOptions);
  }

  return { changed: true, session: updated };
}
