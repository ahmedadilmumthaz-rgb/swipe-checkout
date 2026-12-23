import assert from 'node:assert/strict';
import http from 'node:http';
import { after, before, describe, it } from 'node:test';
import express from 'express';
import { createApp, type AppContext } from '../src/app.js';
import { isReturnUrlAllowed } from '../src/security.js';
import {
  HEADER_WEBHOOK_ID,
  HEADER_WEBHOOK_SIGNATURE,
  HEADER_WEBHOOK_TIMESTAMP,
  signWebhookPayload,
  verifyWebhookSignature,
} from '../src/webhooks/signature.js';

function startServer(app: express.Express): Promise<{ server: http.Server; baseUrl: string }> {
  return new Promise((resolve) => {
    const server = app.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      if (!addr || typeof addr === 'string') {
        throw new Error('Unexpected server address');
      }
      resolve({ server, baseUrl: `http://127.0.0.1:${addr.port}` });
    });
  });
}

function closeServer(server: http.Server): Promise<void> {
  return new Promise((resolve, reject) => {
    server.close((err) => (err ? reject(err) : resolve()));
  });
}

describe('Standard Webhooks signature & return URL security', () => {
  it('signs and verifies valid webhook payloads', () => {
    const secret = 'whsec_abcdef1234567890';
    const id = 'msg_01J00000000000000000000000';
    const ts = String(Math.floor(Date.now() / 1000));
    const body = JSON.stringify({ eventType: 'transaction.state_changed', data: { status: 'COMPLETED' } });
    const sig = signWebhookPayload(secret, id, ts, body);

    assert.equal(verifyWebhookSignature(secret, id, ts, sig, body).ok, true);
    assert.equal(verifyWebhookSignature(secret, id, ts, 'v1,bad_sig', body).ok, false);
    assert.equal(verifyWebhookSignature(secret, id, String(Number(ts) - 600), sig, body).ok, false);
  });

  it('enforces wildcard subdomain return_url allowlist safely', () => {
    const allowed = ['https://*.boliflow.com'];
    assert.equal(isReturnUrlAllowed('https://crm.boliflow.com/billing/success', allowed), true);
    assert.equal(isReturnUrlAllowed('https://invoices.boliflow.com/done?x=1', allowed), true);
    assert.equal(isReturnUrlAllowed('https://evilboliflow.com/phish', allowed), false);
    assert.equal(isReturnUrlAllowed('https://evil.com/redirect', allowed), false);
    assert.equal(isReturnUrlAllowed('http://crm.boliflow.com/insecure', allowed), false);
    assert.equal(isReturnUrlAllowed('javascript:alert(1)', allowed), false);
  });
});

describe('Centralized Swipe Checkout Hub end-to-end', () => {
  const SWIPE_WEBHOOK_SECRET = 'whsec_swipe_central_secret_123';
  const ADMIN_KEY = 'test-admin-key';

  let hubCtx: AppContext;
  let hubServer: http.Server;
  let hubUrl: string;

  let receiverServer: http.Server;
  let receiverUrl: string;
  const receivedAppWebhooks: Array<{
    headers: http.IncomingHttpHeaders;
    rawBody: string;
    parsed: any;
  }> = [];

  before(async () => {
    // 1. Start mock SaaS app webhook receiver
    const receiverApp = express();
    receiverApp.use('/webhook', express.raw({ type: 'application/json' }), (req, res) => {
      const rawBody = Buffer.isBuffer(req.body) ? req.body.toString('utf8') : '';
      receivedAppWebhooks.push({
        headers: req.headers,
        rawBody,
        parsed: JSON.parse(rawBody),
      });
      res.status(200).json({ ok: true });
    });
    const rec = await startServer(receiverApp);
    receiverServer = rec.server;
    receiverUrl = rec.baseUrl;

    // 2. Start Checkout Hub
    hubCtx = createApp({
      port: 0,
      baseUrl: 'https://checkout.boliflow.com',
      databasePath: ':memory:',
      adminApiKey: ADMIN_KEY,
      swipeMode: 'mock',
      swipeWebhookSecret: SWIPE_WEBHOOK_SECRET,
    });
    const hub = await startServer(hubCtx.app);
    hubServer = hub.server;
    hubUrl = hub.baseUrl;
  });

  after(async () => {
    await closeServer(hubServer);
    await closeServer(receiverServer);
    hubCtx.db.close();
  });

  it('routes checkout, verifies Swipe webhook, and forwards signed webhook to the owning SaaS app', async () => {
    // 1. Register two SaaS apps: crm and invoices
    const crmRes = await fetch(`${hubUrl}/admin/apps`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Admin-Key': ADMIN_KEY,
      },
      body: JSON.stringify({
        name: 'Boliflow CRM',
        slug: 'crm',
        webhook_url: `${receiverUrl}/webhook`,
        allowed_return_origins: ['https://*.boliflow.com'],
      }),
    });
    assert.equal(crmRes.status, 201);
    const crmApp = (await crmRes.json()) as any;
    assert.ok(crmApp.api_key.startsWith('bf_live_'));
    assert.ok(crmApp.webhook_secret.startsWith('whsec_'));

    const invRes = await fetch(`${hubUrl}/admin/apps`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Admin-Key': ADMIN_KEY,
      },
      body: JSON.stringify({
        name: 'Boliflow Invoices',
        slug: 'invoices',
        webhook_url: `${receiverUrl}/webhook`,
        allowed_return_origins: ['https://*.boliflow.com'],
      }),
    });
    assert.equal(invRes.status, 201);
    const invApp = (await invRes.json()) as any;

    // 2. Rejects disallowed return_url
    const badReturnRes = await fetch(`${hubUrl}/api/v1/checkout/sessions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${crmApp.api_key}`,
      },
      body: JSON.stringify({
        amount: 100,
        currency: 'MVR',
        return_url: 'https://attacker.com/steal',
      }),
    });
    assert.equal(badReturnRes.status, 400);

    // 3. Create checkout session from CRM app
    const createRes = await fetch(`${hubUrl}/api/v1/checkout/sessions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${crmApp.api_key}`,
      },
      body: JSON.stringify({
        amount: 250.5,
        currency: 'MVR',
        type: 'QR',
        description: 'CRM Pro Plan',
        external_order_id: 'ord_crm_9001',
        return_url: 'https://crm.boliflow.com/billing/complete',
        cancel_url: 'https://crm.boliflow.com/billing/cancelled',
        metadata: { tenant_id: 'ten_42', plan: 'pro' },
      }),
    });
    assert.equal(createRes.status, 201);
    const session = (await createRes.json()) as any;
    assert.ok(session.session_id.startsWith('chk_'));
    assert.equal(session.checkout_url, `https://checkout.boliflow.com/pay/${session.session_id}`);
    assert.equal(session.status, 'PENDING');
    assert.ok(session.qr_data.length > 20);

    // 4. App isolation: Invoices app cannot read CRM's session
    const crossTenantRes = await fetch(
      `${hubUrl}/api/v1/checkout/sessions/${session.session_id}`,
      { headers: { Authorization: `Bearer ${invApp.api_key}` } },
    );
    assert.equal(crossTenantRes.status, 404);

    // 5. Hosted checkout page renders properly
    const pageRes = await fetch(`${hubUrl}/pay/${session.session_id}`);
    assert.equal(pageRes.status, 200);
    const html = await pageRes.text();
    assert.ok(html.includes('Boliflow CRM'));
    assert.ok(html.includes('250.50 MVR'));
    assert.ok(html.includes('https://crm.boliflow.com/billing/complete'));

    // 6. Swipe webhook with invalid signature is rejected
    const swipeBody = JSON.stringify({
      eventType: 'transaction.state_changed',
      data: {
        transaction_id: session.swipe_payment_id,
        transaction_code: session.short_code,
        wallet_id: 'wal_main',
        status: 'COMPLETED',
        amount: 250.5,
        currency: 'MVR',
      },
    });
    const badWhRes = await fetch(`${hubUrl}/webhooks/swipe`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        [HEADER_WEBHOOK_ID]: 'msg_1',
        [HEADER_WEBHOOK_TIMESTAMP]: String(Math.floor(Date.now() / 1000)),
        [HEADER_WEBHOOK_SIGNATURE]: 'v1,invalid',
      },
      body: swipeBody,
    });
    assert.equal(badWhRes.status, 401);

    // 7. Valid Swipe webhook transitions session and forwards signed webhook to CRM
    const msgId = 'msg_swipe_001';
    const ts = String(Math.floor(Date.now() / 1000));
    const sig = signWebhookPayload(SWIPE_WEBHOOK_SECRET, msgId, ts, swipeBody);

    const whRes = await fetch(`${hubUrl}/webhooks/swipe`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        [HEADER_WEBHOOK_ID]: msgId,
        [HEADER_WEBHOOK_TIMESTAMP]: ts,
        [HEADER_WEBHOOK_SIGNATURE]: sig,
      },
      body: swipeBody,
    });
    assert.equal(whRes.status, 200);
    const whJson = (await whRes.json()) as any;
    assert.equal(whJson.matched, true);
    assert.equal(whJson.status, 'COMPLETED');
    assert.equal(whJson.changed, true);

    // Verify CRM received the forwarded webhook with valid signature
    assert.equal(receivedAppWebhooks.length, 1);
    const forwarded = receivedAppWebhooks[0];
    assert.equal(forwarded.parsed.eventType, 'checkout.session.completed');
    assert.equal(forwarded.parsed.data.session_id, session.session_id);
    assert.equal(forwarded.parsed.data.external_order_id, 'ord_crm_9001');
    assert.deepEqual(forwarded.parsed.data.metadata, { tenant_id: 'ten_42', plan: 'pro' });

    const forwardedSigCheck = verifyWebhookSignature(
      crmApp.webhook_secret,
      forwarded.headers[HEADER_WEBHOOK_ID] as string,
      forwarded.headers[HEADER_WEBHOOK_TIMESTAMP] as string,
      forwarded.headers[HEADER_WEBHOOK_SIGNATURE] as string,
      forwarded.rawBody,
    );
    assert.equal(forwardedSigCheck.ok, true);

    // 8. Duplicate Swipe webhook is idempotent (no duplicate app webhook)
    const dupWhRes = await fetch(`${hubUrl}/webhooks/swipe`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        [HEADER_WEBHOOK_ID]: msgId,
        [HEADER_WEBHOOK_TIMESTAMP]: ts,
        [HEADER_WEBHOOK_SIGNATURE]: sig,
      },
      body: swipeBody,
    });
    assert.equal(dupWhRes.status, 200);
    const dupJson = (await dupWhRes.json()) as any;
    assert.equal(dupJson.changed, false);
    assert.equal(receivedAppWebhooks.length, 1);

    // 9. CRM backend can also verify status via GET /api/v1/checkout/sessions/:id
    const statusRes = await fetch(
      `${hubUrl}/api/v1/checkout/sessions/${session.session_id}`,
      { headers: { Authorization: `Bearer ${crmApp.api_key}` } },
    );
    assert.equal(statusRes.status, 200);
    const statusJson = (await statusRes.json()) as any;
    assert.equal(statusJson.status, 'COMPLETED');
    assert.ok(statusJson.paid_at);
  });

  it('syncs payment status directly with Swipe when ?sync=true is passed', async () => {
    const appsRes = await fetch(`${hubUrl}/admin/apps`, {
      headers: { 'X-Admin-Key': ADMIN_KEY },
    });
    const { apps } = (await appsRes.json()) as any;
    const invoicesApp = apps.find((a: any) => a.slug === 'invoices');

    const rotRes = await fetch(`${hubUrl}/admin/apps/${invoicesApp.id}/rotate-key`, {
      method: 'POST',
      headers: { 'X-Admin-Key': ADMIN_KEY },
    });
    const { api_key } = (await rotRes.json()) as any;

    const createRes = await fetch(`${hubUrl}/api/v1/checkout/sessions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${api_key}`,
      },
      body: JSON.stringify({
        amount: 99,
        currency: 'MVR',
        external_order_id: 'inv_555',
        return_url: 'https://invoices.boliflow.com/paid',
      }),
    });
    const session = (await createRes.json()) as any;

    // Simulate Swipe marking the payment COMPLETED on Swipe's side without webhook arriving yet
    hubCtx.swipeClient.simulatePaymentStatus?.(session.swipe_payment_id, 'COMPLETED');

    const syncRes = await fetch(
      `${hubUrl}/api/v1/checkout/sessions/${session.session_id}?sync=true`,
      { headers: { Authorization: `Bearer ${api_key}` } },
    );
    assert.equal(syncRes.status, 200);
    const synced = (await syncRes.json()) as any;
    assert.equal(synced.status, 'COMPLETED');
    assert.equal(receivedAppWebhooks.length, 2);
  });
});
