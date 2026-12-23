import { createApp } from './app.js';

const { app, config, db } = createApp();

const server = app.listen(config.port, () => {
  console.log(`Boliflow Swipe Checkout Hub listening on port ${config.port}`);
  console.log(`Mode: ${config.swipeMode} | Public Base URL: ${config.baseUrl}`);
  console.log(`Swipe Webhook URL: ${config.baseUrl}/webhooks/swipe`);
});

function shutdown() {
  server.close(() => {
    db.close();
    process.exit(0);
  });
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
