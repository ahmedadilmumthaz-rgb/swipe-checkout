# Baremetal VPS Deployment Guide (`checkout.boliflow.com`)

This guide deploys the **Boliflow Swipe Checkout Hub** on a baremetal Linux VPS (Ubuntu/Debian) running on **port `3012`**, behind **Nginx** with a **Cloudflare Origin Server Certificate** in `/etc/nginx/ssl`.

---

## 1. Prerequisites on the VPS

- **Ubuntu 22.04 / 24.04** (or Debian 12+)
- **Node.js 24 LTS** (or >= 22.5, required for built-in `node:sqlite`)
- **Nginx**
- **Cloudflare DNS**: Proxied (`Orange Cloud`) `A` record for `checkout.boliflow.com` pointing to your VPS IP, with SSL/TLS encryption mode set to **Full (strict)** in Cloudflare.

Install Node.js 24 and Nginx:
```bash
sudo apt update && sudo apt install -y curl nginx ufw
curl -fsSL https://deb.nodesource.com/setup_24.x | sudo -E bash -
sudo apt install -y nodejs
node -v   # Should be v24.x
```

---

## 2. Place Cloudflare Origin Certificate in `/etc/nginx/ssl`

1. In **Cloudflare Dashboard → SSL/TLS → Origin Server → Create Certificate**, generate an Origin Certificate covering `checkout.boliflow.com` (and/or `*.boliflow.com`).
2. Save the certificate and private key on the VPS:

```bash
sudo mkdir -p /etc/nginx/ssl
sudo nano /etc/nginx/ssl/origin.crt   # Paste Origin Certificate PEM
sudo nano /etc/nginx/ssl/origin.key   # Paste Private Key PEM

sudo chown root:root /etc/nginx/ssl/origin.crt /etc/nginx/ssl/origin.key
sudo chmod 644 /etc/nginx/ssl/origin.crt
sudo chmod 600 /etc/nginx/ssl/origin.key
```
> If your files use different names (e.g. `boliflow.com.pem` / `boliflow.com.key`), update `ssl_certificate` and `ssl_certificate_key` in the Nginx config below.

---

## 3. Deploy the Application

Create a dedicated system user and app directory:
```bash
sudo useradd --system --create-home --shell /bin/bash boliflow || true
sudo mkdir -p /opt/boliflow-checkout
sudo chown -R boliflow:boliflow /opt/boliflow-checkout
```

Copy or clone your repository into `/opt/boliflow-checkout`, then install and build:
```bash
sudo -u boliflow bash -c '
  cd /opt/boliflow-checkout
  npm ci
  npm run build
'
```

Create `/opt/boliflow-checkout/.env` (restricted permissions):
```bash
sudo -u boliflow tee /opt/boliflow-checkout/.env > /dev/null <<'EOF'
PORT=3012
BASE_URL=https://checkout.boliflow.com
DATABASE_PATH=/opt/boliflow-checkout/data/checkout.db
ADMIN_API_KEY=REPLACE_WITH_LONG_RANDOM_SECRET

# Use "dev" for sandbox (merchant-api.swipeapp.dev) or "prod" for live (merchants-api.swipe.mv)
SWIPE_MODE=prod
SWIPE_BASE_URL=
SWIPE_CLIENT_ID=YOUR_SWIPE_CLIENT_ID
SWIPE_CLIENT_SECRET=YOUR_SWIPE_CLIENT_SECRET
SWIPE_WEBHOOK_SECRET=whsec_YOUR_SWIPE_WEBHOOK_SECRET
EOF

sudo chmod 600 /opt/boliflow-checkout/.env
```
> Generate a strong `ADMIN_API_KEY` with: `openssl rand -hex 32`

---

## 4. Create `systemd` Service (Port `3012`)

Create `/etc/systemd/system/boliflow-checkout.service`:
```ini
[Unit]
Description=Boliflow Swipe Checkout Hub
After=network.target

[Service]
Type=simple
User=boliflow
Group=boliflow
WorkingDirectory=/opt/boliflow-checkout
EnvironmentFile=/opt/boliflow-checkout/.env
ExecStart=/usr/bin/node /opt/boliflow-checkout/dist/server.js
Restart=always
RestartSec=3
NoNewPrivileges=true
PrivateTmp=true

[Install]
WantedBy=multi-user.target
```

Enable and start the service:
```bash
sudo systemctl daemon-reload
sudo systemctl enable --now boliflow-checkout
sudo systemctl status boliflow-checkout
```

Verify it is listening locally on port `3012`:
```bash
curl -s http://127.0.0.1:3012/health
# Expected: {"ok":true,"mode":"prod"}
```

---

## 5. Configure Nginx Reverse Proxy (`/etc/nginx/sites-available/checkout.boliflow.com`)

Create `/etc/nginx/sites-available/checkout.boliflow.com`:
```nginx
server {
    listen 80;
    listen [::]:80;
    server_name checkout.boliflow.com;

    return 301 https://$host$request_uri;
}

server {
    listen 443 ssl http2;
    listen [::]:443 ssl http2;
    server_name checkout.boliflow.com;

    ssl_certificate     /etc/nginx/ssl/origin.crt;
    ssl_certificate_key /etc/nginx/ssl/origin.key;
    ssl_protocols       TLSv1.2 TLSv1.3;
    ssl_ciphers         HIGH:!aNULL:!MD5;

    # Keep raw webhook bodies intact and reject oversized payloads
    client_max_body_size 1m;

    # SSE endpoint for real-time payment status on /pay/:sessionId
    location ~ ^/pay/[^/]+/events$ {
        proxy_pass http://127.0.0.1:3012;
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_set_header Connection "";

        proxy_buffering off;
        proxy_cache off;
        chunked_transfer_encoding on;
        proxy_read_timeout 3600s;
    }

    location / {
        proxy_pass http://127.0.0.1:3012;
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
    }
}
```

Enable the site, test Nginx, and reload:
```bash
sudo ln -sf /etc/nginx/sites-available/checkout.boliflow.com /etc/nginx/sites-enabled/checkout.boliflow.com
sudo nginx -t
sudo systemctl reload nginx
```

---

## 6. Firewall Setup

Only expose SSH, HTTP, and HTTPS — keep port `3012` bound to `127.0.0.1` behind Nginx:
```bash
sudo ufw allow OpenSSH
sudo ufw allow 80/tcp
sudo ufw allow 443/tcp
sudo ufw enable
```

---

## 7. Swipe Merchant Portal & Post-Deploy Verification

1. In [Swipe Merchant Portal](https://merchant.swipe.mv), set your **Webhook URL** to:
   ```
   https://checkout.boliflow.com/webhooks/swipe
   ```
2. Verify health over HTTPS:
   ```bash
   curl -s https://checkout.boliflow.com/health
   ```
3. Check logs anytime:
   ```bash
   sudo journalctl -u boliflow-checkout -f
   ```

---

## 8. Updating to a New Version

```bash
cd /opt/boliflow-checkout
sudo -u boliflow git pull
sudo -u boliflow npm ci
sudo -u boliflow npm run build
sudo systemctl restart boliflow-checkout
```
