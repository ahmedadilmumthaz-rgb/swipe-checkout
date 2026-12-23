# Boliflow Swipe Checkout Hub — API Reference

Base URL (production): `https://checkout.boliflow.com`  
Content-Type: `application/json` (except SSE `/pay/:sessionId/events` and HTML `/pay/:sessionId`)

---

## Authentication

| API Surface | Header | Format |
| :--- | :--- | :--- |
| **Admin API** (`/admin/*`) | `X-Admin-Key` | `X-Admin-Key: <ADMIN_API_KEY>` |
| **Checkout API** (`/api/v1/checkout/*`) | `Authorization` | `Authorization: Bearer bf_live_<hex>` |
| **Swipe Webhook** (`/webhooks/swipe`) | Standard Webhooks | `webhook-id`, `webhook-timestamp`, `webhook-signature` |

> [!IMPORTANT]
> Never expose `ADMIN_API_KEY` or per-app `bf_live_...` API keys in frontend/browser code. Always call the Checkout API from your SaaS app's backend server.

---

## 1. Admin API (`/admin`)

### Register a SaaS App
`POST /admin/apps`

Creates a tenant app record for one of your `*.boliflow.com` apps and issues its API key and webhook signing secret.

**Request Body**
```json
{
  "name": "Boliflow CRM",
  "slug": "crm",
  "webhook_url": "https://crm.boliflow.com/api/webhooks/swipe",
  "allowed_return_origins": [
    "https://*.boliflow.com",
    "http://localhost:3000"
  ]
}
```
- `name` (string, required): Display name shown on the hosted checkout page.
- `slug` (string, required): Unique lowercase identifier matching `^[a-z0-9-]+$`.
- `webhook_url` (string, optional): Endpoint on your SaaS app where the Hub will POST signed session events.
- `allowed_return_origins` (string[], optional): Origin allowlist for `return_url` and `cancel_url`. Defaults to `["https://*.boliflow.com", "http://localhost:3000"]`.

**Response `201 Created`**
```json
{
  "id": "app_1a2b3c4d5e6f7a8b",
  "name": "Boliflow CRM",
  "slug": "crm",
  "api_key": "bf_live_9f8e7d6c...",
  "api_key_prefix": "bf_live_9f8e7d",
  "webhook_url": "https://crm.boliflow.com/api/webhooks/swipe",
  "webhook_secret": "whsec_4a5b6c7d...",
  "allowed_return_origins": ["https://*.boliflow.com", "http://localhost:3000"],
  "active": true,
  "created_at": "2026-12-24T00:00:00.000Z"
}
```
> `api_key` is only returned once at creation (or rotation). Store it securely in your SaaS app's environment variables.

---

### List Registered Apps
`GET /admin/apps`

**Response `200 OK`**
```json
{
  "apps": [
    {
      "id": "app_1a2b3c4d5e6f7a8b",
      "name": "Boliflow CRM",
      "slug": "crm",
      "api_key_prefix": "bf_live_9f8e7d",
      "webhook_url": "https://crm.boliflow.com/api/webhooks/swipe",
      "allowed_return_origins": ["https://*.boliflow.com"],
      "active": true,
      "created_at": "2026-12-24T00:00:00.000Z"
    }
  ]
}
```

---

### Update App Settings
`PATCH /admin/apps/:appId`

**Request Body** (all fields optional)
```json
{
  "webhook_url": "https://crm.boliflow.com/api/v2/webhooks/swipe",
  "allowed_return_origins": ["https://crm.boliflow.com"],
  "active": true
}
```

---

### Rotate App API Key
`POST /admin/apps/:appId/rotate-key`

Immediately invalidates the previous `api_key` and returns a new `api_key` and `api_key_prefix`.

---

### List Sessions & Webhook Deliveries
- `GET /admin/sessions?app_id=...&status=PENDING|COMPLETED|EXPIRED|CANCELLED&limit=50`
- `GET /admin/deliveries?limit=50`

---

## 2. Checkout API (`/api/v1/checkout`)

### Create a Checkout Session
`POST /api/v1/checkout/sessions`

Creates a Swipe payment under your single Swipe wallet and binds it to your SaaS app, order ID, return URL, and custom metadata.

**Headers**
```
Authorization: Bearer bf_live_...
Content-Type: application/json
```

**Request Body**
```json
{
  "amount": 150.00,
  "currency": "MVR",
  "type": "QR",
  "description": "Pro Plan - Monthly",
  "external_order_id": "ord_12345",
  "return_url": "https://crm.boliflow.com/billing/success",
  "cancel_url": "https://crm.boliflow.com/billing/cancel",
  "metadata": {
    "tenant_id": "ten_42",
    "plan": "pro"
  }
}
```
- `amount` (number, required): Positive payment amount.
- `currency` (`"MVR" | "USD"`, default `"MVR"`).
- `type` (`"QR" | "LINK" | "CONTACT"`, default `"QR"`).
- `description` (string, optional): Shown to the user on the checkout page and Swipe payment.
- `recipient_vpa` (string, optional): Required by Swipe when `type` is `"CONTACT"`.
- `external_order_id` (string, optional): Your app's order/invoice ID. Echoed in webhooks and redirect query params.
- `return_url` (string, required): URL to redirect the user back to after payment. Must match `allowed_return_origins`.
- `cancel_url` (string, optional): URL to redirect the user to on cancel/expiry. Must match `allowed_return_origins`.
- `metadata` (object, optional): Arbitrary JSON metadata stored by the Hub and returned in webhooks and session GET responses.

**Response `201 Created`**
```json
{
  "session_id": "chk_7f8e9d...",
  "checkout_url": "https://checkout.boliflow.com/pay/chk_7f8e9d...",
  "swipe_payment_id": "550e8400-e29b-41d4-a716-446655440000",
  "short_code": "SWP-A1B2C3",
  "reference": "SWP-A1B2C3",
  "amount": 150,
  "currency": "MVR",
  "type": "QR",
  "description": "Pro Plan - Monthly",
  "qr_data": "<base64 PNG>",
  "payment_url": null,
  "status": "PENDING",
  "external_order_id": "ord_12345",
  "return_url": "https://crm.boliflow.com/billing/success",
  "cancel_url": "https://crm.boliflow.com/billing/cancel",
  "metadata": {
    "tenant_id": "ten_42",
    "plan": "pro"
  },
  "paid_at": null,
  "created_at": "2026-12-24T00:00:00.000Z",
  "updated_at": "2026-12-24T00:00:00.000Z"
}
```

---

### Get / Verify Checkout Session Status
`GET /api/v1/checkout/sessions/:sessionId`  
`GET /api/v1/checkout/sessions/:sessionId?sync=true`

- Scoped to the authenticated app (returns `404` if owned by another app).
- Pass `?sync=true` on your `return_url` handler to force a live status check against Swipe's `GET /api/v1/payments/{paymentId}` if the session is still `PENDING`. If Swipe reports a new status, the Hub updates the session and dispatches the webhook.

**Response `200 OK`**  
Same schema as `201 Created` above, with updated `status` (`PENDING` | `COMPLETED` | `EXPIRED` | `CANCELLED`) and `paid_at`.

---

## 3. Hosted Checkout Page & Redirects

### Checkout UI
`GET /pay/:sessionId`

Redirect your user's browser to `checkout_url`. The page:
1. Displays your app name, description, amount, short code, and Swipe QR code (or payment link).
2. Subscribes to `GET /pay/:sessionId/events` (Server-Sent Events) for real-time updates.
3. Automatically redirects the browser to `return_url` (on `COMPLETED`) or `cancel_url` (on `EXPIRED` / `CANCELLED`) with query parameters appended:
   ```
   https://crm.boliflow.com/billing/success?session_id=chk_...&status=COMPLETED&external_order_id=ord_12345
   ```

> [!WARNING]
> Never mark an order as paid solely from the `status=COMPLETED` query parameter on `return_url`. Always verify via your webhook handler or `GET /api/v1/checkout/sessions/:sessionId?sync=true` on the backend.

---

## 4. Outgoing Webhooks (Hub → Your SaaS App)

When a session transitions from `PENDING` to `COMPLETED`, `EXPIRED`, or `CANCELLED`, the Hub sends a `POST` request to your app's `webhook_url` (with up to 3 attempts on non-2xx/network errors).

### Headers
```
Content-Type: application/json
X-Webhook-Event-Type: checkout.session.completed
webhook-id: msg_<uuid>
webhook-timestamp: <unix_seconds>
webhook-signature: v1,<base64_hmac_sha256>
```

### Payload
```json
{
  "eventType": "checkout.session.completed",
  "data": {
    "session_id": "chk_7f8e9d...",
    "swipe_payment_id": "550e8400-e29b-41d4-a716-446655440000",
    "swipe_short_code": "SWP-A1B2C3",
    "swipe_reference": "SWP-A1B2C3",
    "external_order_id": "ord_12345",
    "status": "COMPLETED",
    "amount": 150,
    "currency": "MVR",
    "metadata": {
      "tenant_id": "ten_42",
      "plan": "pro"
    },
    "paid_at": "2026-12-24T00:01:12.000Z",
    "updated_at": "2026-12-24T00:01:12.000Z"
  }
}
```

### Verifying `webhook-signature`
1. Reject if `|now_unix_seconds - int(webhook-timestamp)| > 300` (5-minute replay window).
2. Strip the `whsec_` prefix from your app's `webhook_secret`.
3. Compute `HMAC-SHA256` over the UTF-8 string:
   ```
   {webhook-id}.{webhook-timestamp}.{raw_request_body}
   ```
4. Base64-encode the digest and compare in constant time against the signature after `v1,` in `webhook-signature`.

---

## 5. Error Codes

| HTTP Status | Meaning |
| :--- | :--- |
| `400` | Validation error (invalid `amount`, `currency`, `type`, or disallowed `return_url` origin) |
| `401` | Missing/invalid `X-Admin-Key`, `Bearer` API key, or webhook signature |
| `404` | Session or app not found (or session belongs to a different app) |
| `409` | App `slug` already exists |
| `502` | Upstream Swipe API error |
