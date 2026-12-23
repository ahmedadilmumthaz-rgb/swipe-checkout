# Implementation Plans for Different App Stacks

This guide provides step-by-step integration plans for connecting any SaaS app on `*.boliflow.com` to `checkout.boliflow.com`.

## Universal Integration Checklist (Every Stack)

1. **Register the app once** via `POST https://checkout.boliflow.com/admin/apps` and store these environment variables in your SaaS app:
   - `CHECKOUT_HUB_URL=https://checkout.boliflow.com`
   - `CHECKOUT_APP_API_KEY=bf_live_...`
   - `CHECKOUT_WEBHOOK_SECRET=whsec_...`
2. **Create checkout session (Backend)** → `POST /api/v1/checkout/sessions` → redirect user to `checkout_url`.
3. **Receive & verify webhook (Backend)** → `POST /api/webhooks/swipe` → verify `webhook-signature` → fulfill order idempotently → return `200 OK`.
4. **Verify on return page (Backend)** → when user lands on `return_url?session_id=chk_...`, call `GET /api/v1/checkout/sessions/:sessionId?sync=true` before showing "Payment Confirmed" (in case the webhook is still in flight).

---

## Plan 1: Next.js (App Router / TypeScript)

### Files to Add
1. `lib/checkoutHub.ts` — Typed client + webhook signature verifier.
2. `app/api/billing/checkout/route.ts` — Creates a session and returns `{ checkout_url }`.
3. `app/api/webhooks/swipe/route.ts` — Verifies raw body HMAC and marks order paid.
4. `app/billing/success/page.tsx` — Server Component that verifies `session_id` via `?sync=true`.

### Step-by-Step Code

**`lib/checkoutHub.ts`**
```ts
import crypto from 'node:crypto';

const HUB_URL = process.env.CHECKOUT_HUB_URL!;
const API_KEY = process.env.CHECKOUT_APP_API_KEY!;
const WEBHOOK_SECRET = process.env.CHECKOUT_WEBHOOK_SECRET!;

export async function createCheckoutSession(input: {
  amount: number;
  currency?: 'MVR' | 'USD';
  description: string;
  external_order_id: string;
  return_url: string;
  cancel_url?: string;
  metadata?: Record<string, unknown>;
}) {
  const res = await fetch(`${HUB_URL}/api/v1/checkout/sessions`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${API_KEY}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ currency: 'MVR', type: 'QR', ...input }),
  });
  if (!res.ok) throw new Error(`Checkout Hub error: ${await res.text()}`);
  return res.json() as Promise<{ session_id: string; checkout_url: string }>;
}

export async function getCheckoutSession(sessionId: string, sync = false) {
  const res = await fetch(
    `${HUB_URL}/api/v1/checkout/sessions/${encodeURIComponent(sessionId)}${sync ? '?sync=true' : ''}`,
    {
      headers: { Authorization: `Bearer ${API_KEY}` },
      cache: 'no-store',
    },
  );
  if (!res.ok) throw new Error(`Checkout Hub error: ${await res.text()}`);
  return res.json() as Promise<{
    session_id: string;
    status: 'PENDING' | 'COMPLETED' | 'EXPIRED' | 'CANCELLED';
    external_order_id: string | null;
    amount: number;
    currency: string;
    metadata: Record<string, unknown> | null;
  }>;
}

export function verifyHubWebhook(headers: Headers, rawBody: string): boolean {
  const id = headers.get('webhook-id');
  const ts = headers.get('webhook-timestamp');
  const sig = headers.get('webhook-signature');
  if (!id || !ts || !sig) return false;

  if (Math.abs(Math.floor(Date.now() / 1000) - Number(ts)) > 300) return false;

  const key = WEBHOOK_SECRET.startsWith('whsec_') ? WEBHOOK_SECRET.slice(6) : WEBHOOK_SECRET;
  const expected = crypto
    .createHmac('sha256', Buffer.from(key, 'utf8'))
    .update(`${id}.${ts}.${rawBody}`)
    .digest('base64');

  const candidate = sig.split(',').pop()?.trim() ?? '';
  const a = Buffer.from(candidate);
  const b = Buffer.from(expected);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}
```

**`app/api/webhooks/swipe/route.ts`**
```ts
import { NextResponse } from 'next/server';
import { verifyHubWebhook } from '@/lib/checkoutHub';

export async function POST(req: Request) {
  const rawBody = await req.text();
  if (!verifyHubWebhook(req.headers, rawBody)) {
    return NextResponse.json({ error: 'Invalid signature' }, { status: 401 });
  }

  const event = JSON.parse(rawBody);
  if (event.eventType === 'checkout.session.completed') {
    const { external_order_id, session_id, amount } = event.data;
    // TODO: Idempotently mark order paid in your DB (e.g. WHERE status = 'PENDING')
  }

  return NextResponse.json({ received: true });
}
```

**`app/billing/success/page.tsx`**
```tsx
import { getCheckoutSession } from '@/lib/checkoutHub';

export default async function BillingSuccessPage({
  searchParams,
}: {
  searchParams: Promise<{ session_id?: string }>;
}) {
  const { session_id } = await searchParams;
  if (!session_id) return <div>Missing session_id</div>;

  const session = await getCheckoutSession(session_id, true);
  if (session.status !== 'COMPLETED') {
    return <div>Payment status: {session.status}</div>;
  }

  return <div>Payment confirmed for order {session.external_order_id}!</div>;
}
```

---

## Plan 2: Node.js / Express (or Fastify / NestJS)

### Implementation Steps
1. Create a Checkout route `POST /billing/pay` that calls `POST /api/v1/checkout/sessions` and redirects (`res.redirect(303, session.checkout_url)` or returns JSON `{ checkout_url }` for an SPA).
2. Mount `express.raw({ type: 'application/json' })` **only** on `/webhooks/checkout-hub` before `express.json()`, so `req.body` is a `Buffer` for HMAC verification.
3. On `GET /billing/return`, read `req.query.session_id`, call `GET /api/v1/checkout/sessions/:id?sync=true`, and render/redirect based on `status === 'COMPLETED'`.

```ts
// Express webhook route
app.post(
  '/webhooks/checkout-hub',
  express.raw({ type: 'application/json' }),
  async (req, res) => {
    const rawBody = req.body.toString('utf8');
    if (!verifyHubWebhook(req.headers, rawBody)) {
      return res.status(401).json({ error: 'Invalid signature' });
    }
    const event = JSON.parse(rawBody);
    if (event.eventType === 'checkout.session.completed') {
      await markOrderPaidIdempotently(event.data.external_order_id, event.data.session_id);
    }
    res.json({ received: true });
  },
);
```

---

## Plan 3: Python (FastAPI / Django)

### Implementation Steps
1. Install `httpx` (FastAPI) or `requests` (Django).
2. Use `hmac` + `hashlib.sha256` + `base64` with `hmac.compare_digest` for webhook verification.

```python
import base64
import hashlib
import hmac
import os
import time
import httpx
from fastapi import APIRouter, Header, HTTPException, Request

router = APIRouter()
HUB_URL = os.environ["CHECKOUT_HUB_URL"]
API_KEY = os.environ["CHECKOUT_APP_API_KEY"]
WEBHOOK_SECRET = os.environ["CHECKOUT_WEBHOOK_SECRET"]


async def create_checkout_session(amount: float, order_id: str, return_url: str):
    async with httpx.AsyncClient() as client:
        resp = await client.post(
            f"{HUB_URL}/api/v1/checkout/sessions",
            headers={"Authorization": f"Bearer {API_KEY}"},
            json={
                "amount": amount,
                "currency": "MVR",
                "type": "QR",
                "external_order_id": order_id,
                "return_url": return_url,
            },
            timeout=10.0,
        )
        resp.raise_for_status()
        return resp.json()


def verify_signature(raw_body: bytes, msg_id: str, ts: str, sig_header: str) -> bool:
    if abs(int(time.time()) - int(ts)) > 300:
        return False
    secret = WEBHOOK_SECRET.removeprefix("whsec_").encode("utf-8")
    signed_payload = f"{msg_id}.{ts}.".encode("utf-8") + raw_body
    expected = base64.b64encode(hmac.new(secret, signed_payload, hashlib.sha256).digest()).decode()
    candidate = sig_header.split(",")[-1].strip()
    return hmac.compare_digest(candidate, expected)


@router.post("/webhooks/swipe")
async def swipe_webhook(
    request: Request,
    webhook_id: str = Header(...),
    webhook_timestamp: str = Header(...),
    webhook_signature: str = Header(...),
):
    raw_body = await request.body()
    if not verify_signature(raw_body, webhook_id, webhook_timestamp, webhook_signature):
        raise HTTPException(status_code=401, detail="Invalid signature")
    payload = await request.json()
    if payload.get("eventType") == "checkout.session.completed":
        data = payload["data"]
        # TODO: Mark order data["external_order_id"] as paid idempotently
    return {"received": True}
```
> **Django note:** Decorate the webhook view with `@csrf_exempt` and read `request.body` directly.

---

## Plan 4: PHP / Laravel

### Implementation Steps
1. Add `CHECKOUT_HUB_URL`, `CHECKOUT_APP_API_KEY`, `CHECKOUT_WEBHOOK_SECRET` to `.env` and `config/services.php`.
2. Exclude `/webhooks/swipe` from CSRF verification in `bootstrap/app.php` (Laravel 11+) or `VerifyCsrfToken`.
3. Create `SwipeCheckoutController`:

```php
<?php

namespace App\Http\Controllers;

use Illuminate\Http\Request;
use Illuminate\Support\Facades\Http;

class SwipeCheckoutController extends Controller
{
    public function start(Request $request)
    {
        $response = Http::withToken(config('services.checkout_hub.key'))
            ->post(config('services.checkout_hub.url') . '/api/v1/checkout/sessions', [
                'amount' => 150.00,
                'currency' => 'MVR',
                'type' => 'QR',
                'description' => 'Subscription Renewal',
                'external_order_id' => 'ord_12345',
                'return_url' => route('billing.success'),
                'cancel_url' => route('billing.cancel'),
            ])
            ->throw()
            ->json();

        return redirect()->away($response['checkout_url']);
    }

    public function webhook(Request $request)
    {
        $id = $request->header('webhook-id', '');
        $ts = $request->header('webhook-timestamp', '');
        $sig = $request->header('webhook-signature', '');
        $raw = $request->getContent();

        if (!$id || !$ts || !$sig || abs(time() - (int) $ts) > 300) {
            return response()->json(['error' => 'Invalid headers'], 401);
        }

        $secret = preg_replace('/^whsec_/', '', config('services.checkout_hub.webhook_secret'));
        $expected = base64_encode(hash_hmac('sha256', "{$id}.{$ts}.{$raw}", $secret, true));
        $candidate = trim(last(explode(',', $sig)));

        if (!hash_equals($expected, $candidate)) {
            return response()->json(['error' => 'Invalid signature'], 401);
        }

        $payload = json_decode($raw, true);
        if (($payload['eventType'] ?? '') === 'checkout.session.completed') {
            // TODO: Mark $payload['data']['external_order_id'] paid idempotently
        }

        return response()->json(['received' => true]);
    }
}
```

---

## Plan 5: Go (`net/http`)

### Implementation Steps
1. Use `net/http` + `encoding/json` to call `POST /api/v1/checkout/sessions`.
2. In your webhook handler, read `io.ReadAll(io.LimitReader(r.Body, 1<<20))`, verify `webhook-id`, `webhook-timestamp`, and `webhook-signature` with `crypto/hmac` + `crypto/sha256` + `hmac.Equal`.

```go
func verifyHubWebhook(secret, id, ts, sigHeader string, body []byte) bool {
	if id == "" || ts == "" || sigHeader == "" {
		return false
	}
	tsSec, err := strconv.ParseInt(ts, 10, 64)
	if err != nil || absInt64(time.Now().Unix()-tsSec) > 300 {
		return false
	}
	key := strings.TrimPrefix(secret, "whsec_")
	mac := hmac.New(sha256.New, []byte(key))
	mac.Write([]byte(id + "." + ts + "."))
	mac.Write(body)
	expected := base64.StdEncoding.EncodeToString(mac.Sum(nil))

	parts := strings.Split(sigHeader, ",")
	candidate := strings.TrimSpace(parts[len(parts)-1])
	return hmac.Equal([]byte(candidate), []byte(expected))
}
```

---

## Plan 6: Client-Side SPA (React / Vue / Vite) + Separate API Backend

For SPAs hosted on `app.boliflow.com` with a separate API server (`api.app.boliflow.com`):
1. **Frontend** clicks "Pay with Swipe" → calls **your own backend** `POST /api/orders/:id/pay` (using the user's normal session/JWT).
2. **Your Backend** calls `POST https://checkout.boliflow.com/api/v1/checkout/sessions` with `return_url: "https://app.boliflow.com/checkout/complete"` and returns `{ checkout_url }` to the SPA.
3. **Frontend** runs `window.location.assign(checkout_url)`.
4. After payment, `checkout.boliflow.com` redirects the browser to `https://app.boliflow.com/checkout/complete?session_id=chk_...&status=COMPLETED&external_order_id=...`.
5. **Frontend** `/checkout/complete` page calls **your own backend** `GET /api/orders/:id/verify?session_id=chk_...`, which calls `GET https://checkout.boliflow.com/api/v1/checkout/sessions/:session_id?sync=true` and returns the confirmed order state.
