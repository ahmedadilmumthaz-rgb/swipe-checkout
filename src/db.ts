import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

export type PaymentStatus = 'PENDING' | 'COMPLETED' | 'EXPIRED' | 'CANCELLED';
export type PaymentType = 'QR' | 'LINK' | 'CONTACT';
export type Currency = 'MVR' | 'USD';

export interface SaasAppRecord {
  id: string;
  name: string;
  slug: string;
  api_key_hash: string;
  api_key_prefix: string;
  webhook_url: string | null;
  webhook_secret: string;
  allowed_return_origins: string; // JSON string[]
  active: number;
  created_at: string;
}

export interface CheckoutSessionRecord {
  id: string;
  app_id: string;
  swipe_payment_id: string | null;
  swipe_short_code: string | null;
  swipe_reference: string | null;
  amount: number;
  currency: Currency;
  payment_type: PaymentType;
  description: string | null;
  qr_data: string | null;
  payment_url: string | null;
  status: PaymentStatus;
  external_order_id: string | null;
  return_url: string;
  cancel_url: string | null;
  metadata: string | null; // JSON object
  paid_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface WebhookDeliveryRecord {
  id: string;
  session_id: string;
  app_id: string;
  event_type: string;
  target_url: string;
  status: 'PENDING' | 'DELIVERED' | 'FAILED';
  attempts: number;
  last_http_status: number | null;
  last_error: string | null;
  created_at: string;
  delivered_at: string | null;
}

export function initDatabase(dbPath: string): DatabaseSync {
  if (dbPath !== ':memory:') {
    const dir = path.dirname(path.resolve(dbPath));
    fs.mkdirSync(dir, { recursive: true });
  }

  const db = new DatabaseSync(dbPath);
  if (dbPath !== ':memory:') {
    db.exec('PRAGMA journal_mode = WAL;');
  }
  db.exec('PRAGMA foreign_keys = ON;');

  db.exec(`
    CREATE TABLE IF NOT EXISTS apps (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      slug TEXT NOT NULL UNIQUE,
      api_key_hash TEXT NOT NULL UNIQUE,
      api_key_prefix TEXT NOT NULL,
      webhook_url TEXT,
      webhook_secret TEXT NOT NULL,
      allowed_return_origins TEXT NOT NULL,
      active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS checkout_sessions (
      id TEXT PRIMARY KEY,
      app_id TEXT NOT NULL,
      swipe_payment_id TEXT UNIQUE,
      swipe_short_code TEXT,
      swipe_reference TEXT,
      amount REAL NOT NULL,
      currency TEXT NOT NULL,
      payment_type TEXT NOT NULL,
      description TEXT,
      qr_data TEXT,
      payment_url TEXT,
      status TEXT NOT NULL,
      external_order_id TEXT,
      return_url TEXT NOT NULL,
      cancel_url TEXT,
      metadata TEXT,
      paid_at TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      FOREIGN KEY (app_id) REFERENCES apps(id)
    );

    CREATE INDEX IF NOT EXISTS idx_sessions_app_id ON checkout_sessions(app_id);
    CREATE INDEX IF NOT EXISTS idx_sessions_swipe_id ON checkout_sessions(swipe_payment_id);
    CREATE INDEX IF NOT EXISTS idx_sessions_status ON checkout_sessions(status);

    CREATE TABLE IF NOT EXISTS webhook_deliveries (
      id TEXT PRIMARY KEY,
      session_id TEXT NOT NULL,
      app_id TEXT NOT NULL,
      event_type TEXT NOT NULL,
      target_url TEXT NOT NULL,
      status TEXT NOT NULL,
      attempts INTEGER NOT NULL DEFAULT 0,
      last_http_status INTEGER,
      last_error TEXT,
      created_at TEXT NOT NULL,
      delivered_at TEXT,
      FOREIGN KEY (session_id) REFERENCES checkout_sessions(id),
      FOREIGN KEY (app_id) REFERENCES apps(id)
    );

    CREATE INDEX IF NOT EXISTS idx_deliveries_session ON webhook_deliveries(session_id);
  `);

  return db;
}
