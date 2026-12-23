import type { DatabaseSync } from 'node:sqlite';
import { Router, type Request, type Response } from 'express';
import type { AppConfig } from '../config.js';
import type { CheckoutSessionRecord, PaymentStatus, SaasAppRecord } from '../db.js';
import type { SessionEventBus } from '../events.js';
import { appendRedirectParams } from '../security.js';
import { updateSessionStatusIfChanged } from '../services/sessionService.js';
import type { SwipeClient } from '../swipe/types.js';

function escapeHtml(str: string): string {
  return str
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function buildSuccessRedirectUrl(session: CheckoutSessionRecord): string {
  return appendRedirectParams(session.return_url, {
    session_id: session.id,
    status: session.status,
    external_order_id: session.external_order_id,
  });
}

function buildCancelRedirectUrl(session: CheckoutSessionRecord): string {
  const target = session.cancel_url || session.return_url;
  return appendRedirectParams(target, {
    session_id: session.id,
    status: session.status,
    external_order_id: session.external_order_id,
  });
}

export function createPayPageRouter(
  db: DatabaseSync,
  config: AppConfig,
  swipeClient: SwipeClient,
  eventBus: SessionEventBus,
): Router {
  const router = Router();

  // Hosted checkout page: GET /pay/:sessionId
  router.get('/pay/:sessionId', (req: Request, res: Response) => {
    const sessionId = String(req.params.sessionId);
    const session = db
      .prepare('SELECT * FROM checkout_sessions WHERE id = ?')
      .get(sessionId) as unknown as CheckoutSessionRecord | undefined;

    if (!session) {
      res.status(404).send('<h1>Checkout session not found</h1>');
      return;
    }

    const app = db
      .prepare('SELECT * FROM apps WHERE id = ?')
      .get(session.app_id) as unknown as SaasAppRecord;

    const successRedirectUrl = buildSuccessRedirectUrl(session);
    const cancelRedirectUrl = buildCancelRedirectUrl(session);
    const isMock = config.swipeMode === 'mock';

    const qrBlock = session.qr_data
      ? `<div class="qr-wrap"><img src="data:image/png;base64,${escapeHtml(session.qr_data)}" alt="Swipe Pay QR Code" /></div>`
      : '';

    const linkBlock = session.payment_url
      ? `<a class="btn btn-primary" href="${escapeHtml(session.payment_url)}" target="_blank" rel="noopener">Open Swipe Payment</a>`
      : '';

    const mockControls = isMock
      ? `<div class="mock-box">
          <div class="mock-title">Sandbox Mode (${escapeHtml(config.swipeMode)})</div>
          <div class="mock-actions">
            <button type="button" class="btn btn-mock-ok" onclick="simulateStatus('COMPLETED')">Simulate Paid</button>
            <button type="button" class="btn btn-mock-fail" onclick="simulateStatus('EXPIRED')">Simulate Expired</button>
          </div>
        </div>`
      : '';

    const html = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>Pay ${escapeHtml(session.amount.toFixed(2))} ${escapeHtml(session.currency)} — ${escapeHtml(app.name)}</title>
  <style>
    :root { --bg: #0b1020; --card: #131a2e; --border: #253052; --text: #f1f5f9; --muted: #94a3b8; --accent: #38bdf8; --ok: #22c55e; --warn: #f59e0b; --err: #ef4444; }
    * { box-sizing: border-box; }
    body { margin: 0; font-family: system-ui, -apple-system, Segoe UI, Roboto, sans-serif; background: radial-gradient(circle at top, #17203a, var(--bg)); color: var(--text); min-height: 100vh; display: flex; align-items: center; justify-content: center; padding: 20px; }
    .card { width: 100%; max-width: 420px; background: var(--card); border: 1px solid var(--border); border-radius: 16px; padding: 28px; box-shadow: 0 20px 50px rgba(0,0,0,0.45); text-align: center; }
    .brand { font-size: 13px; text-transform: uppercase; letter-spacing: 0.08em; color: var(--accent); font-weight: 700; }
    .desc { margin: 8px 0 4px; font-size: 15px; color: var(--muted); }
    .amount { font-size: 34px; font-weight: 800; margin: 10px 0 18px; letter-spacing: -0.02em; }
    .qr-wrap { background: #fff; padding: 14px; border-radius: 12px; display: inline-block; margin-bottom: 16px; }
    .qr-wrap img { display: block; width: 220px; height: 220px; }
    .code-pill { display: inline-block; background: rgba(56,189,248,0.1); border: 1px solid rgba(56,189,248,0.3); color: var(--accent); padding: 6px 12px; border-radius: 999px; font-family: ui-monospace, monospace; font-size: 13px; margin-bottom: 16px; }
    .status { padding: 12px 14px; border-radius: 10px; font-size: 14px; font-weight: 600; margin-bottom: 16px; background: rgba(245,158,11,0.12); color: var(--warn); border: 1px solid rgba(245,158,11,0.3); }
    .status.completed { background: rgba(34,197,94,0.14); color: var(--ok); border-color: rgba(34,197,94,0.35); }
    .status.failed { background: rgba(239,68,68,0.14); color: var(--err); border-color: rgba(239,68,68,0.35); }
    .btn { display: inline-block; width: 100%; padding: 12px 16px; border-radius: 10px; font-weight: 600; font-size: 14px; text-decoration: none; cursor: pointer; border: none; }
    .btn-primary { background: var(--accent); color: #082f49; margin-bottom: 10px; }
    .btn-ghost { background: transparent; color: var(--muted); border: 1px solid var(--border); }
    .mock-box { margin-top: 20px; padding-top: 16px; border-top: 1px dashed var(--border); }
    .mock-title { font-size: 12px; color: var(--muted); margin-bottom: 8px; }
    .mock-actions { display: flex; gap: 8px; }
    .btn-mock-ok { background: #16a34a; color: #fff; flex: 1; }
    .btn-mock-fail { background: #dc2626; color: #fff; flex: 1; }
  </style>
</head>
<body>
  <div class="card">
    <div class="brand">${escapeHtml(app.name)} &bull; Swipe Pay</div>
    ${session.description ? `<div class="desc">${escapeHtml(session.description)}</div>` : ''}
    <div class="amount">${escapeHtml(session.amount.toFixed(2))} ${escapeHtml(session.currency)}</div>
    ${qrBlock}
    ${session.swipe_short_code ? `<div><span class="code-pill">Code: ${escapeHtml(session.swipe_short_code)}</span></div>` : ''}
    ${linkBlock}
    <div id="statusBox" class="status">Waiting for payment in Swipe app...</div>
    <a class="btn btn-ghost" href="${escapeHtml(cancelRedirectUrl)}">Cancel &amp; Return to ${escapeHtml(app.name)}</a>
    ${mockControls}
  </div>

  <script>
    const sessionId = ${JSON.stringify(session.id)};
    const successUrl = ${JSON.stringify(successRedirectUrl)};
    const cancelUrl = ${JSON.stringify(cancelRedirectUrl)};
    const statusBox = document.getElementById('statusBox');

    function handleStatus(status) {
      if (status === 'COMPLETED') {
        statusBox.className = 'status completed';
        statusBox.textContent = 'Payment received! Redirecting back...';
        setTimeout(() => { window.location.href = successUrl; }, 900);
        return true;
      }
      if (status === 'EXPIRED' || status === 'CANCELLED') {
        statusBox.className = 'status failed';
        statusBox.textContent = 'Payment ' + status.toLowerCase() + '. Redirecting...';
        setTimeout(() => { window.location.href = cancelUrl; }, 1200);
        return true;
      }
      return false;
    }

    if (!handleStatus(${JSON.stringify(session.status)})) {
      const es = new EventSource('/pay/' + encodeURIComponent(sessionId) + '/events');
      es.onmessage = (ev) => {
        try {
          const payload = JSON.parse(ev.data);
          if (handleStatus(payload.status)) {
            es.close();
          }
        } catch {}
      };
    }

    async function simulateStatus(status) {
      await fetch('/pay/' + encodeURIComponent(sessionId) + '/mock-status', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status })
      });
    }
  </script>
</body>
</html>`;

    res.type('html').send(html);
  });

  // Public SSE endpoint for the hosted checkout page
  router.get('/pay/:sessionId/events', (req: Request, res: Response) => {
    const sessionId = String(req.params.sessionId);
    const session = db
      .prepare('SELECT * FROM checkout_sessions WHERE id = ?')
      .get(sessionId) as unknown as CheckoutSessionRecord | undefined;

    if (!session) {
      res.status(404).json({ error: 'Session not found' });
      return;
    }

    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders?.();

    const sendEvent = (status: PaymentStatus, paidAt: string | null) => {
      res.write(`data: ${JSON.stringify({ session_id: session.id, status, paid_at: paidAt })}\n\n`);
    };

    sendEvent(session.status, session.paid_at);

    if (session.status !== 'PENDING') {
      res.end();
      return;
    }

    const unsubscribe = eventBus.subscribe(session.id, (ev) => {
      sendEvent(ev.status, ev.paidAt);
      if (ev.status !== 'PENDING') {
        cleanup();
        res.end();
      }
    });

    // Resilient fallback poll against Swipe in case webhook is delayed
    const pollTimer = setInterval(async () => {
      if (!session.swipe_payment_id) return;
      try {
        const latest = db
          .prepare('SELECT * FROM checkout_sessions WHERE id = ?')
          .get(session.id) as unknown as CheckoutSessionRecord | undefined;
        if (!latest || latest.status !== 'PENDING') {
          cleanup();
          res.end();
          return;
        }
        const swipeStatus = await swipeClient.getPaymentStatus(session.swipe_payment_id);
        await updateSessionStatusIfChanged(db, eventBus, latest, swipeStatus.status);
      } catch {
        // Ignore transient poll errors
      }
    }, 4000);

    const cleanup = () => {
      unsubscribe();
      clearInterval(pollTimer);
    };

    req.on('close', cleanup);
  });

  // Mock-only simulation endpoint for local testing
  if (config.swipeMode === 'mock') {
    router.post('/pay/:sessionId/mock-status', async (req: Request, res: Response) => {
      const status = req.body?.status as PaymentStatus | undefined;
      if (status !== 'COMPLETED' && status !== 'EXPIRED' && status !== 'CANCELLED') {
        res.status(400).json({ error: 'status must be COMPLETED, EXPIRED, or CANCELLED' });
        return;
      }

      const sessionId = String(req.params.sessionId);
      const session = db
        .prepare('SELECT * FROM checkout_sessions WHERE id = ?')
        .get(sessionId) as unknown as CheckoutSessionRecord | undefined;

      if (!session) {
        res.status(404).json({ error: 'Session not found' });
        return;
      }

      if (session.swipe_payment_id && swipeClient.simulatePaymentStatus) {
        swipeClient.simulatePaymentStatus(session.swipe_payment_id, status);
      }

      const result = await updateSessionStatusIfChanged(db, eventBus, session, status);
      res.json({ session_id: result.session.id, status: result.session.status });
    });
  }

  return router;
}
