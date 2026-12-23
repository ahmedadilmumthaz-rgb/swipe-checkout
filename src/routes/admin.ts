import crypto from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { Router, type Request, type Response, type NextFunction } from 'express';
import type { AppConfig } from '../config.js';
import type { SaasAppRecord } from '../db.js';
import {
  generateApiKey,
  generateWebhookSecret,
  hashApiKey,
  timingSafeEqualStr,
} from '../security.js';

export function createAdminRouter(db: DatabaseSync, config: AppConfig): Router {
  const router = Router();

  router.use((req: Request, res: Response, next: NextFunction) => {
    const provided = req.header('x-admin-key') ?? '';
    if (!provided || !timingSafeEqualStr(provided, config.adminApiKey)) {
      res.status(401).json({ error: 'Unauthorized: invalid X-Admin-Key' });
      return;
    }
    next();
  });

  // Register a new SaaS app (e.g. crm.boliflow.com)
  router.post('/apps', (req: Request, res: Response) => {
    const { name, slug, webhook_url, allowed_return_origins } = req.body ?? {};

    if (!name || typeof name !== 'string' || !slug || typeof slug !== 'string') {
      res.status(400).json({ error: 'name and slug are required strings' });
      return;
    }

    if (!/^[a-z0-9-]+$/.test(slug)) {
      res.status(400).json({ error: 'slug must match /^[a-z0-9-]+$/' });
      return;
    }

    const origins = Array.isArray(allowed_return_origins) && allowed_return_origins.length > 0
      ? allowed_return_origins.filter((o): o is string => typeof o === 'string')
      : ['https://*.boliflow.com', 'http://localhost:3000'];

    const existing = db.prepare('SELECT id FROM apps WHERE slug = ?').get(slug);
    if (existing) {
      res.status(409).json({ error: `App with slug "${slug}" already exists` });
      return;
    }

    const id = `app_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`;
    const rawApiKey = generateApiKey();
    const apiKeyHash = hashApiKey(rawApiKey);
    const apiKeyPrefix = rawApiKey.slice(0, 14);
    const webhookSecret = generateWebhookSecret();
    const createdAt = new Date().toISOString();

    db.prepare(`
      INSERT INTO apps (
        id, name, slug, api_key_hash, api_key_prefix,
        webhook_url, webhook_secret, allowed_return_origins, active, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, ?)
    `).run(
      id,
      name.trim(),
      slug.trim(),
      apiKeyHash,
      apiKeyPrefix,
      typeof webhook_url === 'string' && webhook_url.trim() ? webhook_url.trim() : null,
      webhookSecret,
      JSON.stringify(origins),
      createdAt,
    );

    res.status(201).json({
      id,
      name: name.trim(),
      slug: slug.trim(),
      api_key: rawApiKey, // Returned only once at creation
      api_key_prefix: apiKeyPrefix,
      webhook_url: typeof webhook_url === 'string' && webhook_url.trim() ? webhook_url.trim() : null,
      webhook_secret: webhookSecret,
      allowed_return_origins: origins,
      active: true,
      created_at: createdAt,
    });
  });

  // List registered apps
  router.get('/apps', (_req: Request, res: Response) => {
    const rows = db
      .prepare('SELECT * FROM apps ORDER BY created_at DESC')
      .all() as unknown as SaasAppRecord[];

    res.json({
      apps: rows.map((row) => ({
        id: row.id,
        name: row.name,
        slug: row.slug,
        api_key_prefix: row.api_key_prefix,
        webhook_url: row.webhook_url,
        allowed_return_origins: JSON.parse(row.allowed_return_origins),
        active: Boolean(row.active),
        created_at: row.created_at,
      })),
    });
  });

  // Update app settings
  router.patch('/apps/:appId', (req: Request, res: Response) => {
    const appId = String(req.params.appId);
    const app = db
      .prepare('SELECT * FROM apps WHERE id = ?')
      .get(appId) as unknown as SaasAppRecord | undefined;

    if (!app) {
      res.status(404).json({ error: 'App not found' });
      return;
    }

    const { webhook_url, allowed_return_origins, active } = req.body ?? {};
    const nextWebhookUrl =
      webhook_url !== undefined
        ? (typeof webhook_url === 'string' && webhook_url.trim() ? webhook_url.trim() : null)
        : app.webhook_url;
    const nextOrigins = Array.isArray(allowed_return_origins)
      ? JSON.stringify(allowed_return_origins)
      : app.allowed_return_origins;
    const nextActive = typeof active === 'boolean' ? (active ? 1 : 0) : app.active;

    db.prepare(`
      UPDATE apps SET webhook_url = ?, allowed_return_origins = ?, active = ? WHERE id = ?
    `).run(nextWebhookUrl, nextOrigins, nextActive, app.id);

    res.json({
      id: app.id,
      name: app.name,
      slug: app.slug,
      webhook_url: nextWebhookUrl,
      allowed_return_origins: JSON.parse(nextOrigins),
      active: Boolean(nextActive),
    });
  });

  // Rotate app API key
  router.post('/apps/:appId/rotate-key', (req: Request, res: Response) => {
    const appId = String(req.params.appId);
    const app = db
      .prepare('SELECT * FROM apps WHERE id = ?')
      .get(appId) as unknown as SaasAppRecord | undefined;

    if (!app) {
      res.status(404).json({ error: 'App not found' });
      return;
    }

    const rawApiKey = generateApiKey();
    const apiKeyHash = hashApiKey(rawApiKey);
    const apiKeyPrefix = rawApiKey.slice(0, 14);

    db.prepare('UPDATE apps SET api_key_hash = ?, api_key_prefix = ? WHERE id = ?').run(
      apiKeyHash,
      apiKeyPrefix,
      app.id,
    );

    res.json({
      id: app.id,
      api_key: rawApiKey,
      api_key_prefix: apiKeyPrefix,
    });
  });

  // List recent sessions across apps
  router.get('/sessions', (req: Request, res: Response) => {
    const limit = Math.min(Number(req.query.limit || 50), 200);
    const appId = typeof req.query.app_id === 'string' ? req.query.app_id : null;
    const status = typeof req.query.status === 'string' ? req.query.status : null;

    const clauses: string[] = [];
    const params: (string | number)[] = [];
    if (appId) {
      clauses.push('app_id = ?');
      params.push(appId);
    }
    if (status) {
      clauses.push('status = ?');
      params.push(status);
    }

    const where = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';
    params.push(limit);

    const sessions = db
      .prepare(`SELECT * FROM checkout_sessions ${where} ORDER BY created_at DESC LIMIT ?`)
      .all(...params);

    res.json({ sessions });
  });

  // List recent webhook deliveries
  router.get('/deliveries', (req: Request, res: Response) => {
    const limit = Math.min(Number(req.query.limit || 50), 200);
    const deliveries = db
      .prepare('SELECT * FROM webhook_deliveries ORDER BY created_at DESC LIMIT ?')
      .all(limit);

    res.json({ deliveries });
  });

  return router;
}
