import fs from 'node:fs';
import path from 'node:path';

export type SwipeMode = 'mock' | 'dev' | 'prod' | 'custom';

export interface AppConfig {
  port: number;
  baseUrl: string;
  databasePath: string;
  adminApiKey: string;
  swipeMode: SwipeMode;
  swipeBaseUrl: string;
  swipeClientId: string;
  swipeClientSecret: string;
  swipeWebhookSecret: string;
}

const SWIPE_BASE_URLS: Record<Exclude<SwipeMode, 'custom'>, string> = {
  mock: 'http://mock.swipe.local',
  dev: 'https://merchant-api.swipeapp.dev',
  prod: 'https://merchants-api.swipe.mv',
};

export function loadConfig(overrides: Partial<AppConfig> = {}): AppConfig {
  const envPath = path.resolve(process.cwd(), '.env');
  if (fs.existsSync(envPath) && typeof process.loadEnvFile === 'function') {
    try {
      process.loadEnvFile(envPath);
    } catch {
      // Ignore if already loaded or unreadable
    }
  }

  const swipeMode = (overrides.swipeMode ??
    (process.env.SWIPE_MODE as SwipeMode | undefined) ??
    'mock') as SwipeMode;

  const swipeBaseUrl =
    overrides.swipeBaseUrl ??
    (swipeMode === 'custom'
      ? (process.env.SWIPE_BASE_URL || SWIPE_BASE_URLS.dev)
      : SWIPE_BASE_URLS[swipeMode]);

  return {
    port: overrides.port ?? Number(process.env.PORT || 3000),
    baseUrl: (overrides.baseUrl ?? process.env.BASE_URL ?? 'http://localhost:3000').replace(/\/+$/, ''),
    databasePath: overrides.databasePath ?? process.env.DATABASE_PATH ?? './data/checkout.db',
    adminApiKey: overrides.adminApiKey ?? process.env.ADMIN_API_KEY ?? 'change-me-admin-secret',
    swipeMode,
    swipeBaseUrl: swipeBaseUrl.replace(/\/+$/, ''),
    swipeClientId: overrides.swipeClientId ?? process.env.SWIPE_CLIENT_ID ?? '',
    swipeClientSecret: overrides.swipeClientSecret ?? process.env.SWIPE_CLIENT_SECRET ?? '',
    swipeWebhookSecret: overrides.swipeWebhookSecret ?? process.env.SWIPE_WEBHOOK_SECRET ?? 'whsec_test_secret',
  };
}
