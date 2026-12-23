import crypto from 'node:crypto';
import QRCode from 'qrcode';
import type { AppConfig } from '../config.js';
import type { PaymentStatus } from '../db.js';
import type {
  CreateSwipePaymentRequest,
  SwipeClient,
  SwipePaymentResponse,
} from './types.js';

interface CachedToken {
  accessToken: string;
  expiresAtMs: number;
}

export class HttpSwipeClient implements SwipeClient {
  private readonly baseUrl: string;
  private readonly clientId: string;
  private readonly clientSecret: string;
  private cachedToken: CachedToken | null = null;
  private inflightTokenPromise: Promise<string> | null = null;

  constructor(config: Pick<AppConfig, 'swipeBaseUrl' | 'swipeClientId' | 'swipeClientSecret'>) {
    this.baseUrl = config.swipeBaseUrl.replace(/\/+$/, '');
    this.clientId = config.swipeClientId;
    this.clientSecret = config.swipeClientSecret;
  }

  private async getAccessToken(): Promise<string> {
    const now = Date.now();
    if (this.cachedToken && this.cachedToken.expiresAtMs - 60_000 > now) {
      return this.cachedToken.accessToken;
    }

    if (this.inflightTokenPromise) {
      return this.inflightTokenPromise;
    }

    this.inflightTokenPromise = (async () => {
      try {
        if (!this.clientId || !this.clientSecret) {
          throw new Error('SWIPE_CLIENT_ID and SWIPE_CLIENT_SECRET must be configured');
        }

        const body = new URLSearchParams({
          grant_type: 'client_credentials',
          client_id: this.clientId,
          client_secret: this.clientSecret,
        });

        const res = await fetch(`${this.baseUrl}/oauth2/token`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          body: body.toString(),
        });

        if (!res.ok) {
          const text = await res.text();
          throw new Error(`Swipe OAuth2 token error (${res.status}): ${text}`);
        }

        const data = (await res.json()) as {
          access_token: string;
          expires_in?: number;
        };

        const ttlSeconds = typeof data.expires_in === 'number' ? data.expires_in : 300;
        this.cachedToken = {
          accessToken: data.access_token,
          expiresAtMs: Date.now() + ttlSeconds * 1000,
        };
        return data.access_token;
      } finally {
        this.inflightTokenPromise = null;
      }
    })();

    return this.inflightTokenPromise;
  }

  async createPayment(req: CreateSwipePaymentRequest): Promise<SwipePaymentResponse> {
    const token = await this.getAccessToken();
    const res = await fetch(`${this.baseUrl}/api/v1/payments`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        amount: req.amount,
        currency: req.currency ?? 'MVR',
        type: req.type ?? 'QR',
        ...(req.description ? { description: req.description } : {}),
        ...(req.recipient_vpa ? { recipient_vpa: req.recipient_vpa } : {}),
      }),
    });

    if (!res.ok) {
      const text = await res.text();
      throw new Error(`Swipe createPayment error (${res.status}): ${text}`);
    }

    return (await res.json()) as SwipePaymentResponse;
  }

  async getPaymentStatus(paymentId: string): Promise<SwipePaymentResponse> {
    const token = await this.getAccessToken();
    const res = await fetch(`${this.baseUrl}/api/v1/payments/${encodeURIComponent(paymentId)}`, {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${token}`,
      },
    });

    if (!res.ok) {
      const text = await res.text();
      throw new Error(`Swipe getPaymentStatus error (${res.status}): ${text}`);
    }

    return (await res.json()) as SwipePaymentResponse;
  }
}

export class MockSwipeClient implements SwipeClient {
  private readonly payments = new Map<string, SwipePaymentResponse>();

  async createPayment(req: CreateSwipePaymentRequest): Promise<SwipePaymentResponse> {
    const id = crypto.randomUUID();
    const shortCode = `SWP-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
    const paymentType = req.type ?? 'QR';
    const currency = req.currency ?? 'MVR';

    let qrData: string | undefined;
    let paymentUrl: string | undefined;

    if (paymentType === 'QR') {
      const payload = `00020101021229300012mv.swipe.pay0110${shortCode}520400005303462540${req.amount.toFixed(2)}5802MV6304`;
      const dataUrl = await QRCode.toDataURL(payload, { width: 280, margin: 2 });
      qrData = dataUrl.replace(/^data:image\/png;base64,/, '');
    } else if (paymentType === 'LINK') {
      paymentUrl = `https://pay.swipe.mv/mock/${shortCode}`;
    }

    const payment: SwipePaymentResponse = {
      id,
      amount: req.amount,
      currency,
      status: 'PENDING',
      reference: shortCode,
      short_code: shortCode,
      ...(qrData ? { qr_data: qrData } : {}),
      ...(paymentUrl ? { payment_url: paymentUrl } : {}),
      created_at: new Date().toISOString(),
    };

    this.payments.set(id, payment);
    return { ...payment };
  }

  async getPaymentStatus(paymentId: string): Promise<SwipePaymentResponse> {
    const payment = this.payments.get(paymentId);
    if (!payment) {
      throw new Error(`Mock payment not found: ${paymentId}`);
    }
    return { ...payment };
  }

  simulatePaymentStatus(paymentId: string, status: PaymentStatus): SwipePaymentResponse | null {
    const payment = this.payments.get(paymentId);
    if (!payment) return null;
    payment.status = status;
    return { ...payment };
  }
}

export function createSwipeClient(config: AppConfig): SwipeClient {
  if (config.swipeMode === 'mock') {
    return new MockSwipeClient();
  }
  return new HttpSwipeClient(config);
}
