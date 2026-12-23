import type { Currency, PaymentStatus, PaymentType } from '../db.js';

export interface CreateSwipePaymentRequest {
  amount: number;
  currency?: Currency;
  type?: PaymentType;
  description?: string;
  recipient_vpa?: string;
}

export interface SwipePaymentResponse {
  id: string;
  amount: number;
  currency: Currency;
  status: PaymentStatus;
  reference?: string;
  short_code?: string;
  qr_data?: string;
  payment_url?: string;
  created_at?: string;
}

export interface SwipeWebhookEvent {
  eventType: string;
  data: {
    transaction_id: string;
    transaction_code?: string;
    wallet_id?: string;
    status: PaymentStatus;
    amount: number;
    currency: string;
    type?: string;
    entry_type?: string;
    created_at?: string;
    updated_at?: string;
    post_date?: string;
    recipient_vpa?: string;
  };
}

export interface SwipeClient {
  createPayment(req: CreateSwipePaymentRequest): Promise<SwipePaymentResponse>;
  getPaymentStatus(paymentId: string): Promise<SwipePaymentResponse>;
  simulatePaymentStatus?(paymentId: string, status: PaymentStatus): SwipePaymentResponse | null;
}
