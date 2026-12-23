import { Router, type Request, type Response } from 'express';

export function createAdminUiRouter(): Router {
  const router = Router();

  router.get('/', (_req: Request, res: Response) => {
    const html = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>Boliflow Swipe Checkout — Admin Console</title>
  <style>
    :root {
      --bg: #0b1020; --panel: #131a2e; --panel-2: #19223c; --border: #263256;
      --text: #f1f5f9; --muted: #94a3b8; --accent: #38bdf8; --ok: #22c55e;
      --warn: #f59e0b; --err: #ef4444;
    }
    * { box-sizing: border-box; }
    body { margin: 0; font-family: system-ui, -apple-system, Segoe UI, Roboto, sans-serif; background: var(--bg); color: var(--text); line-height: 1.5; }
    .container { max-width: 1080px; margin: 0 auto; padding: 28px 20px 60px; }
    header { display: flex; flex-wrap: wrap; justify-content: space-between; align-items: center; gap: 12px; margin-bottom: 24px; }
    h1 { margin: 0; font-size: 22px; font-weight: 800; letter-spacing: -0.02em; }
    .sub { color: var(--muted); font-size: 13px; }
    .card { background: var(--panel); border: 1px solid var(--border); border-radius: 14px; padding: 20px; margin-bottom: 20px; }
    .card h2 { margin: 0 0 14px; font-size: 16px; font-weight: 700; }
    .row { display: grid; grid-template-columns: repeat(auto-fit, minmax(220px, 1fr)); gap: 12px; }
    label { display: block; font-size: 12px; color: var(--muted); margin-bottom: 4px; font-weight: 600; }
    input { width: 100%; padding: 9px 11px; border-radius: 8px; border: 1px solid var(--border); background: var(--bg); color: var(--text); font-size: 14px; }
    input:focus { outline: none; border-color: var(--accent); }
    .btn { padding: 9px 14px; border-radius: 8px; border: 1px solid transparent; font-size: 13px; font-weight: 600; cursor: pointer; background: var(--accent); color: #082f49; }
    .btn-sm { padding: 5px 10px; font-size: 12px; }
    .btn-ghost { background: transparent; color: var(--text); border-color: var(--border); }
    .btn-danger { background: rgba(239,68,68,0.16); color: #fca5a5; border-color: rgba(239,68,68,0.35); }
    .btn-warn { background: rgba(245,158,11,0.16); color: #fcd34d; border-color: rgba(245,158,11,0.35); }
    .auth-bar { display: flex; gap: 10px; align-items: center; }
    .auth-bar input { width: 260px; }
    .banner { background: rgba(34,197,94,0.12); border: 1px solid rgba(34,197,94,0.35); border-radius: 12px; padding: 16px; margin-bottom: 20px; }
    .banner.err { background: rgba(239,68,68,0.12); border-color: rgba(239,68,68,0.35); color: #fecaca; }
    .secret-line { display: flex; align-items: center; justify-content: space-between; gap: 10px; background: var(--bg); border: 1px solid var(--border); padding: 8px 10px; border-radius: 8px; margin-top: 8px; font-family: ui-monospace, monospace; font-size: 13px; word-break: break-all; }
    table { width: 100%; border-collapse: collapse; font-size: 13px; }
    th, td { text-align: left; padding: 10px 8px; border-bottom: 1px solid var(--border); vertical-align: middle; }
    th { color: var(--muted); font-weight: 600; font-size: 12px; text-transform: uppercase; letter-spacing: 0.04em; }
    .pill { display: inline-block; padding: 2px 8px; border-radius: 999px; font-size: 11px; font-weight: 700; }
    .pill-ok { background: rgba(34,197,94,0.15); color: var(--ok); }
    .pill-warn { background: rgba(245,158,11,0.15); color: var(--warn); }
    .pill-err { background: rgba(239,68,68,0.15); color: var(--err); }
    .tabs { display: flex; gap: 8px; margin-bottom: 14px; }
    .tab { background: var(--panel-2); color: var(--muted); border: 1px solid var(--border); padding: 7px 14px; border-radius: 8px; cursor: pointer; font-size: 13px; font-weight: 600; }
    .tab.active { background: var(--accent); color: #082f49; border-color: var(--accent); }
    .actions { display: flex; gap: 6px; flex-wrap: wrap; }
    .hidden { display: none; }
    .mono { font-family: ui-monospace, monospace; font-size: 12px; }
  </style>
</head>
<body>
  <div class="container">
    <header>
      <div>
        <h1>Boliflow Swipe Checkout &bull; Admin Console</h1>
        <div class="sub">Issue per-app API keys, manage webhook routes, and inspect checkout sessions</div>
      </div>
      <div class="auth-bar">
        <input id="adminKeyInput" type="password" placeholder="Enter ADMIN_API_KEY" />
        <button id="unlockBtn" class="btn" onclick="unlock()">Unlock</button>
        <button id="lockBtn" class="btn btn-ghost hidden" onclick="lock()">Lock</button>
      </div>
    </header>

    <div id="errorBanner" class="banner err hidden"></div>
    <div id="secretBanner" class="banner hidden"></div>

    <div id="mainContent" class="hidden">
      <div class="card">
        <h2>Register New SaaS App</h2>
        <form onsubmit="createApp(event)">
          <div class="row">
            <div>
              <label for="appName">App Name</label>
              <input id="appName" required placeholder="Boliflow CRM" />
            </div>
            <div>
              <label for="appSlug">Slug (lowercase, a-z0-9-)</label>
              <input id="appSlug" required pattern="[a-z0-9-]+" placeholder="crm" />
            </div>
            <div>
              <label for="appWebhook">Webhook URL</label>
              <input id="appWebhook" type="url" placeholder="https://crm.boliflow.com/api/webhooks/swipe" />
            </div>
            <div>
              <label for="appOrigins">Allowed Return Origins (comma-separated)</label>
              <input id="appOrigins" value="https://*.boliflow.com, http://localhost:3000" />
            </div>
          </div>
          <div style="margin-top: 14px;">
            <button type="submit" class="btn">Create App &amp; Issue API Key</button>
          </div>
        </form>
      </div>

      <div class="card">
        <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:10px;">
          <h2 style="margin:0;">Registered Apps</h2>
          <button class="btn btn-sm btn-ghost" onclick="loadAll()">Refresh</button>
        </div>
        <div style="overflow-x:auto;">
          <table>
            <thead>
              <tr>
                <th>App</th>
                <th>Key Prefix</th>
                <th>Webhook URL</th>
                <th>Allowed Origins</th>
                <th>Status</th>
                <th>Actions</th>
              </tr>
            </thead>
            <tbody id="appsBody"></tbody>
          </table>
        </div>
      </div>

      <div class="card">
        <div class="tabs">
          <button id="tabSessions" class="tab active" onclick="switchTab('sessions')">Recent Checkout Sessions</button>
          <button id="tabDeliveries" class="tab" onclick="switchTab('deliveries')">Webhook Deliveries</button>
        </div>

        <div id="sessionsPane" style="overflow-x:auto;">
          <table>
            <thead>
              <tr>
                <th>Session ID</th>
                <th>App</th>
                <th>Order ID</th>
                <th>Amount</th>
                <th>Status</th>
                <th>Created</th>
              </tr>
            </thead>
            <tbody id="sessionsBody"></tbody>
          </table>
        </div>

        <div id="deliveriesPane" class="hidden" style="overflow-x:auto;">
          <table>
            <thead>
              <tr>
                <th>Event</th>
                <th>Target URL</th>
                <th>Status</th>
                <th>Attempts</th>
                <th>HTTP / Error</th>
                <th>Created</th>
              </tr>
            </thead>
            <tbody id="deliveriesBody"></tbody>
          </table>
        </div>
      </div>
    </div>
  </div>

  <script>
    const STORAGE_KEY = 'bf_admin_key';

    function esc(v) {
      return String(v ?? '').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;');
    }

    function getAdminKey() {
      return sessionStorage.getItem(STORAGE_KEY) || '';
    }

    function showError(msg) {
      const el = document.getElementById('errorBanner');
      if (!msg) { el.classList.add('hidden'); el.textContent = ''; return; }
      el.textContent = msg;
      el.classList.remove('hidden');
    }

    function showSecrets(title, items) {
      const el = document.getElementById('secretBanner');
      el.innerHTML = '<strong>' + esc(title) + '</strong><div class="sub" style="margin-top:2px;">Save these now — the API key will not be shown again.</div>' +
        items.map(it =>
          '<div class="secret-line"><span><strong>' + esc(it.label) + ':</strong> ' + esc(it.value) + '</span>' +
          '<button class="btn btn-sm btn-ghost" onclick="copyText(' + JSON.stringify(it.value) + ', this)">Copy</button></div>'
        ).join('');
      el.classList.remove('hidden');
    }

    async function copyText(val, btn) {
      await navigator.clipboard.writeText(val);
      const prev = btn.textContent;
      btn.textContent = 'Copied!';
      setTimeout(() => { btn.textContent = prev; }, 1200);
    }

    async function apiFetch(path, opts = {}) {
      const res = await fetch(path, {
        ...opts,
        headers: {
          'Content-Type': 'application/json',
          'X-Admin-Key': getAdminKey(),
          ...(opts.headers || {})
        }
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || ('HTTP ' + res.status));
      return data;
    }

    async function unlock() {
      const input = document.getElementById('adminKeyInput');
      const key = input.value.trim();
      if (!key) return;
      sessionStorage.setItem(STORAGE_KEY, key);
      try {
        await loadAll();
        showError('');
        document.getElementById('mainContent').classList.remove('hidden');
        document.getElementById('unlockBtn').classList.add('hidden');
        document.getElementById('adminKeyInput').classList.add('hidden');
        document.getElementById('lockBtn').classList.remove('hidden');
      } catch (e) {
        sessionStorage.removeItem(STORAGE_KEY);
        showError(e.message);
      }
    }

    function lock() {
      sessionStorage.removeItem(STORAGE_KEY);
      document.getElementById('mainContent').classList.add('hidden');
      document.getElementById('secretBanner').classList.add('hidden');
      document.getElementById('unlockBtn').classList.remove('hidden');
      document.getElementById('adminKeyInput').classList.remove('hidden');
      document.getElementById('adminKeyInput').value = '';
      document.getElementById('lockBtn').classList.add('hidden');
    }

    async function loadAll() {
      const [appsData, sessionsData, deliveriesData] = await Promise.all([
        apiFetch('/admin/apps'),
        apiFetch('/admin/sessions?limit=30'),
        apiFetch('/admin/deliveries?limit=30'),
      ]);

      document.getElementById('appsBody').innerHTML = appsData.apps.map(a => \`
        <tr>
          <td><strong>\${esc(a.name)}</strong><div class="mono sub">\${esc(a.slug)} &bull; \${esc(a.id)}</div></td>
          <td class="mono">\${esc(a.api_key_prefix)}...</td>
          <td class="mono">\${esc(a.webhook_url || '—')}</td>
          <td class="mono">\${esc((a.allowed_return_origins || []).join(', '))}</td>
          <td><span class="pill \${a.active ? 'pill-ok' : 'pill-err'}">\${a.active ? 'ACTIVE' : 'DISABLED'}</span></td>
          <td>
            <div class="actions">
              <button class="btn btn-sm btn-warn" onclick="rotateKey('\${esc(a.id)}', '\${esc(a.name)}')">Rotate Key</button>
              <button class="btn btn-sm btn-ghost" onclick="editApp('\${esc(a.id)}', '\${esc(a.webhook_url || '')}', '\${esc((a.allowed_return_origins || []).join(', '))}')">Edit</button>
              <button class="btn btn-sm \${a.active ? 'btn-danger' : 'btn-ghost'}" onclick="toggleApp('\${esc(a.id)}', \${!a.active})">\${a.active ? 'Disable' : 'Enable'}</button>
            </div>
          </td>
        </tr>
      \`).join('') || '<tr><td colspan="6" class="sub">No apps registered yet.</td></tr>';

      document.getElementById('sessionsBody').innerHTML = sessionsData.sessions.map(s => {
        const cls = s.status === 'COMPLETED' ? 'pill-ok' : s.status === 'PENDING' ? 'pill-warn' : 'pill-err';
        return \`<tr>
          <td class="mono">\${esc(s.id)}</td>
          <td class="mono">\${esc(s.app_id)}</td>
          <td class="mono">\${esc(s.external_order_id || '—')}</td>
          <td><strong>\${Number(s.amount).toFixed(2)} \${esc(s.currency)}</strong></td>
          <td><span class="pill \${cls}">\${esc(s.status)}</span></td>
          <td class="mono">\${esc(s.created_at)}</td>
        </tr>\`;
      }).join('') || '<tr><td colspan="6" class="sub">No checkout sessions yet.</td></tr>';

      document.getElementById('deliveriesBody').innerHTML = deliveriesData.deliveries.map(d => {
        const cls = d.status === 'DELIVERED' ? 'pill-ok' : d.status === 'PENDING' ? 'pill-warn' : 'pill-err';
        return \`<tr>
          <td class="mono">\${esc(d.event_type)}</td>
          <td class="mono">\${esc(d.target_url)}</td>
          <td><span class="pill \${cls}">\${esc(d.status)}</span></td>
          <td>\${esc(d.attempts)}</td>
          <td class="mono">\${esc(d.last_http_status ?? d.last_error ?? '—')}</td>
          <td class="mono">\${esc(d.created_at)}</td>
        </tr>\`;
      }).join('') || '<tr><td colspan="6" class="sub">No webhook deliveries yet.</td></tr>';
    }

    async function createApp(e) {
      e.preventDefault();
      showError('');
      try {
        const origins = document.getElementById('appOrigins').value
          .split(',').map(s => s.trim()).filter(Boolean);
        const created = await apiFetch('/admin/apps', {
          method: 'POST',
          body: JSON.stringify({
            name: document.getElementById('appName').value.trim(),
            slug: document.getElementById('appSlug').value.trim(),
            webhook_url: document.getElementById('appWebhook').value.trim() || null,
            allowed_return_origins: origins
          })
        });
        showSecrets('App "' + created.name + '" created', [
          { label: 'API Key (Bearer)', value: created.api_key },
          { label: 'Webhook Secret', value: created.webhook_secret }
        ]);
        e.target.reset();
        document.getElementById('appOrigins').value = 'https://*.boliflow.com, http://localhost:3000';
        await loadAll();
      } catch (err) {
        showError(err.message);
      }
    }

    async function rotateKey(appId, name) {
      if (!confirm('Rotate API key for ' + name + '? The old key will stop working immediately.')) return;
      showError('');
      try {
        const res = await apiFetch('/admin/apps/' + encodeURIComponent(appId) + '/rotate-key', { method: 'POST' });
        showSecrets('New API Key for "' + name + '"', [
          { label: 'API Key (Bearer)', value: res.api_key }
        ]);
        await loadAll();
      } catch (err) {
        showError(err.message);
      }
    }

    async function editApp(appId, currentWebhook, currentOrigins) {
      const webhook_url = prompt('Webhook URL (leave empty to clear):', currentWebhook);
      if (webhook_url === null) return;
      const originsStr = prompt('Allowed Return Origins (comma-separated):', currentOrigins);
      if (originsStr === null) return;
      showError('');
      try {
        await apiFetch('/admin/apps/' + encodeURIComponent(appId), {
          method: 'PATCH',
          body: JSON.stringify({
            webhook_url: webhook_url.trim() || null,
            allowed_return_origins: originsStr.split(',').map(s => s.trim()).filter(Boolean)
          })
        });
        await loadAll();
      } catch (err) {
        showError(err.message);
      }
    }

    async function toggleApp(appId, active) {
      showError('');
      try {
        await apiFetch('/admin/apps/' + encodeURIComponent(appId), {
          method: 'PATCH',
          body: JSON.stringify({ active })
        });
        await loadAll();
      } catch (err) {
        showError(err.message);
      }
    }

    function switchTab(tab) {
      const isSessions = tab === 'sessions';
      document.getElementById('tabSessions').classList.toggle('active', isSessions);
      document.getElementById('tabDeliveries').classList.toggle('active', !isSessions);
      document.getElementById('sessionsPane').classList.toggle('hidden', !isSessions);
      document.getElementById('deliveriesPane').classList.toggle('hidden', isSessions);
    }

    if (getAdminKey()) {
      document.getElementById('adminKeyInput').value = getAdminKey();
      unlock();
    }
  </script>
</body>
</html>`;

    res.type('html').send(html);
  });

  return router;
}
