# Boliflow Swipe Checkout Hub (`checkout.boliflow.com`)

A centralized payment gateway and webhook router for **BML Swipe** (`api.swipe.mv`), allowing multiple SaaS apps on `*.boliflow.com` to share **one Swipe wallet, one API key, and one Swipe webhook URL**.

## Why This Exists

Swipe binds **one** OAuth2 client credential pair and **one** webhook URL (`https://checkout.boliflow.com/webhooks/swipe`) per wallet, and `POST /api/v1/payments` does not accept `metadata` or a per-payment `return_url`.

This hub solves that by:
1. Issuing per-app API keys (`bf_live_...`) and per-app webhook secrets (`whsec_...`) to each of your `*.boliflow.com` apps.
2. Creating Swipe payments on behalf of each app and mapping `swipe_payment_id` ↔ `session_id` ↔ `app_id` ↔ `return_url` ↔ `metadata` in SQLite.
3. Hosting a unified checkout page at `https://checkout.boliflow.com/pay/:session_id` with live SSE status updates and automatic redirect back to the originating app's `return_url`.
4. Receiving all Swipe webhooks at `POST /webhooks/swipe`, verifying the Standard Webhooks HMAC-SHA256 signature, and forwarding a signed webhook to the specific SaaS app that created the payment.
5. Providing `GET /api/v1/checkout/sessions/:session_id?sync=true` so any SaaS backend can also verify payment status directly.

## Documentation

- [API Reference](docs/API.md) — Endpoints, authentication, hosted checkout flow, and webhook signature verification.
- [Implementation Plans](docs/IMPLEMENTATION_PLANS.md) — Step-by-step integration guides for Next.js, Express, Python (FastAPI/Django), PHP/Laravel, Go, and SPAs.
- [Baremetal VPS Deployment Guide](docs/DEPLOYMENT.md) — Ubuntu/Debian setup with port `3012`, `systemd`, Nginx, and Cloudflare Origin SSL in `/etc/nginx/ssl`.

## Quick Start

```bash
npm install
cp .env.example .env
npm run dev
```

Run tests:
```bash
npm test
```

Build for production:
```bash
npm run build
npm start
```

## Swipe Merchant Portal Setup

In the [Swipe Merchant Portal](https://merchant.swipe.mv):
1. Set your **Webhook URL** to: `https://checkout.boliflow.com/webhooks/swipe`
2. Copy your **Client ID**, **Client Secret**, and **Webhook Secret** (`whsec_...`) into `.env`.
3. Set `SWIPE_MODE=dev` (for `merchant-api.swipeapp.dev`) or `SWIPE_MODE=prod` (for `merchants-api.swipe.mv`).

## Usage Flow

### 1. Register a SaaS App (Admin)
```bash
curl -X POST https://checkout.boliflow.com/admin/apps \
  -H "X-Admin-Key: $ADMIN_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{
    "name": "Boliflow CRM",
    "slug": "crm",
    "webhook_url": "https://crm.boliflow.com/api/billing/swipe-webhook",
    "allowed_return_origins": ["https://*.boliflow.com"]
  }'
```
Save the returned `api_key` and `webhook_secret`.

### 2. Create a Checkout Session (from your SaaS backend)
```bash
curl -X POST https://checkout.boliflow.com/api/v1/checkout/sessions \
  -H "Authorization: Bearer $APP_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{
    "amount": 150.00,
    "currency": "MVR",
    "type": "QR",
    "description": "Pro Plan - Monthly",
    "external_order_id": "ord_12345",
    "return_url": "https://crm.boliflow.com/billing/success",
    "cancel_url": "https://crm.boliflow.com/billing/cancel",
    "metadata": { "tenant_id": "t_99", "plan": "pro" }
  }'
```
Redirect your user to the returned `checkout_url` (`https://checkout.boliflow.com/pay/chk_...`).

### 3. Verify Payment & Return
- When the user pays via Swipe, `POST /webhooks/swipe` receives `transaction.state_changed`, updates the session, pushes an SSE event to the checkout page (which redirects the user back to `return_url?session_id=...&status=COMPLETED&external_order_id=...`), and POSTs a signed `checkout.session.completed` webhook to your SaaS app's `webhook_url`.
- Your SaaS backend can also query `GET /api/v1/checkout/sessions/:session_id?sync=true` with `Authorization: Bearer $APP_API_KEY` to double-check payment status.
