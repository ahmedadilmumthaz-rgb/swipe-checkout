import express, { type Express } from 'express';
import { loadConfig, type AppConfig } from './config.js';
import { initDatabase } from './db.js';
import { SessionEventBus } from './events.js';
import { createAdminRouter } from './routes/admin.js';
import { createAdminUiRouter } from './routes/adminUi.js';
import { createCheckoutRouter } from './routes/checkout.js';
import { createPayPageRouter } from './routes/payPage.js';
import { createSwipeWebhookRouter } from './routes/webhooks.js';
import { createSwipeClient } from './swipe/client.js';
import type { SwipeClient } from './swipe/types.js';

export interface AppContext {
  app: Express;
  config: AppConfig;
  db: ReturnType<typeof initDatabase>;
  swipeClient: SwipeClient;
  eventBus: SessionEventBus;
}

export function createApp(
  configOverrides: Partial<AppConfig> = {},
  customSwipeClient?: SwipeClient,
): AppContext {
  const config = loadConfig(configOverrides);
  const db = initDatabase(config.databasePath);
  const swipeClient = customSwipeClient ?? createSwipeClient(config);
  const eventBus = new SessionEventBus();

  const app = express();

  // Raw body parser MUST be mounted on /webhooks before express.json()
  // so HMAC signature verification uses the exact raw bytes sent by Swipe.
  app.use('/webhooks', express.raw({ type: 'application/json' }), createSwipeWebhookRouter(db, config, eventBus));

  app.use(express.json());

  app.get('/health', (_req, res) => {
    res.json({ ok: true, mode: config.swipeMode });
  });

  app.use('/admin/ui', createAdminUiRouter());
  app.use('/admin', createAdminRouter(db, config));
  app.use('/api/v1/checkout', createCheckoutRouter(db, config, swipeClient, eventBus));
  app.use('/', createPayPageRouter(db, config, swipeClient, eventBus));

  return { app, config, db, swipeClient, eventBus };
}
