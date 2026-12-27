# dpanel

Docker hosting control panel for **Ubuntu 24.04 LTS**: manage websites (Node/PHP) and MariaDB via a Nuxt web UI.

## Requirements

- Ubuntu 24.04 LTS (22.04 may work; not fully tested)
- Root or sudo
- 2 GB+ RAM recommended
- 10 GB+ free disk
- Ports **80** and **8443** available (80 = sites + panel domain; 8443 = panel via IP only)

## Install

**SSH (recommended)** — step progress on screen; full log in `/var/log/dpanel-install.log`:

```bash
cd /tmp && curl -fsSLO https://raw.githubusercontent.com/vutong/dpanel/main/install.sh && curl -fsSLO https://raw.githubusercontent.com/vutong/dpanel/main/install-screen.sh && grep '^INSTALLER_VERSION=' install.sh && sudo bash install-screen.sh
```

Detach: `Ctrl+A` `D` · Reattach: `sudo screen -r dpanel-install`

**Direct** (keep SSH open; do not pipe to `tee`):

```bash
curl -fsSLO https://raw.githubusercontent.com/vutong/dpanel/main/install.sh && sudo bash install.sh
```

Install takes **15–30 minutes**. Terminal shows step lines only; details: `tail -f /var/log/dpanel-install.log`. Verbose terminal output: `DPANEL_VERBOSE=1`.

Check installer version before running (should be **1.0.36+**):

```bash
grep '^INSTALLER_VERSION=' install.sh
```

### Install failed or stopped mid-way

If `/opt/stack/.env` already exists (steps 1–6 done) but build or Docker failed:

```bash
sudo tail -50 /var/log/dpanel-install.log
sudo bash /opt/stack/infra/scripts/install-continue.sh
```

Common fixes:

| Problem | Action |
|---------|--------|
| `Identifier 'loading' has already been declared` | Pull latest repo (`install.sh` v1.0.35+ fixes panel build) |
| Build `Killed` | Add 2G swap, then `install-continue.sh` |
| `apt lock` | Wait or `sudo dpkg --configure -a`, re-run install |
| `dpanel: command not found` | `sudo ln -sf /opt/stack/infra/scripts/dpanel-cli.sh /usr/local/bin/dpanel` |

### Non-interactive install

```bash
export DPANEL_NONINTERACTIVE=1
export PANEL_DOMAIN=panel.example.com
export ADMIN_EMAIL=admin@example.com
curl -fsSLO https://raw.githubusercontent.com/vutong/dpanel/main/install.sh
sudo -E bash install.sh
```

Default login password is **12345678**. Change after install:

```bash
dpanel setpass 'Your_new_password'
```

### Options

| Variable | Default | Description |
|----------|---------|-------------|
| `DPANEL_SKIP_UPGRADE` | — | Use `DPANEL_FULL_UPGRADE=1` to run `apt upgrade` |
| `DPANEL_FORCE=1` | — | Reinstall over existing `/opt/stack` without prompt |
| `APT_LOCK_WAIT_SEC` | `600` | Max wait for apt lock (unattended-upgrades) |

## After install

- Panel: `https://<panel-domain>` (Cloudflare) or `http://<server-ip>:8443` (bootstrap, no domain yet)
- Summary file: `/opt/stack/CREDENTIALS.txt`
- Default password: `12345678` → `dpanel setpass 'new-password'`
- **MariaDB:** panel settings live in JSON files, not MySQL. MariaDB is for your sites — create databases in the panel (each DB must be linked to a website) and turn on **Database access** on the site (site → Integrations); apps connect to host `mariadb`. New installs do not create a default `dpanel` database. Older VPS may still have an empty one; delete it in phpMyAdmin if you do not use it.

## Update (when repo changes)

```bash
dpanel update-check     # installed vs latest on GitHub
sudo dpanel update      # pull, rebuild, nginx-reload, health --fix (one command)
```

If a snapshot of the previous version exists, **Dashboard → Rollback** (or `sudo dpanel rollback`) restores it. Sites, API keys and env groups stay as they are now.

Keeps `.env`, `data/`, `apps/` (sites), `logs/`, `compose.d/`. Log: `/var/log/dpanel-update.log`.

| Command | Purpose |
|---------|---------|
| `dpanel update` | Full update: sync, rebuild, health `--fix`, **one** nginx-reload at end |
| `dpanel update --check` | Version check only |
| `dpanel update --no-build` | Sync files + restart containers, skip Nuxt rebuild |
| `dpanel update-panel` | Rebuild panel UI only (local `panel/` already changed) |
| `sudo dpanel snapshots` | List update snapshots (id, date, version, size) |
| `sudo dpanel rollback [id]` | Restore a snapshot; without id, the newest one |
| `dpanel version` | Installed version JSON |

**Panel does not open after an update?** Restore over SSH:

```bash
sudo dpanel snapshots
sudo dpanel rollback <id>
```

If the `dpanel` command itself is broken, run the script saved inside the snapshot:

```bash
sudo ls /opt/stack/data/update-backups
S=/opt/stack/data/update-backups/<id>
sudo DPANEL_ROLLBACK_KEEP_SITES=1 bash $S/rollback.sh $S
```

First run on an old install (before `update.sh` existed): `dpanel update` downloads the script automatically.

**Upgrading to the runtime model (Node / PHP / Docker / Compose / Image / Static):**

1. Sites created by older versions (Node in `compose.d/node-*.yml`, PHP on the shared `php-fpm`) are not migrated. Delete them in the panel (**Delete forever**) before `dpanel update`; `dpanel update` stops and lists them if any remain. Then create them again and click **Deploy**. Values from the old `apps/<domain>/.env` go into an env group.
2. `dpanel update` creates `DPANEL_SECRETS_KEY` in `/opt/stack/.env` (also written to `CREDENTIALS.txt`). It encrypts env groups, deploy keys and tokens — **keep a copy**; losing it means losing those secrets.
3. API keys without a site are deleted. Create a new key per site and update the apps that use one.
4. GitHub tokens are no longer used. Private repositories need the site's **deploy key**: site page → **Integrations → Deploy key** → add it on GitHub (repository → Settings → Deploy keys, read-only), then **Deploy**. Public repositories need nothing.

```bash
dpanel status
dpanel health              # full check: docker, nginx, ports, DB, panel API
sudo dpanel health --fix   # auto-fix common issues (nginx down, etc.)
dpanel credentials
dpanel logs dpanel
```

`dpanel update` runs health then a single `nginx-reload` (no duplicate site sync / nginx -t). Skip with `--no-nginx-reload` / `--no-health-fix`.

## SSH when the panel is unavailable

Use these on the VPS as **root** or **sudo**. Stack path: `/opt/stack`. Replace `shop.example.com` with your site’s primary domain (as in `sites.json`).

### Stack and panel

```bash
dpanel status
sudo dpanel health --fix
dpanel credentials
dpanel logs dpanel 200
dpanel logs nginx 100

# Panel UI won’t load — sync repo, rebuild panel, fix nginx
sudo dpanel update
sudo dpanel update-panel          # panel source already updated, skip git pull
sudo dpanel nginx-reload            # regenerate site vhosts from sites.json + routing, reload

# Install stopped after .env was written
sudo tail -50 /var/log/dpanel-install.log
sudo bash /opt/stack/infra/scripts/install-continue.sh

# Reset panel login password (no UI)
dpanel setpass 'Your_new_password'
```

Bootstrap panel (no DNS yet): `http://<server-ip>:8443`

### List sites

```bash
cat /opt/stack/data/panel/sites.json
bash /opt/stack/infra/scripts/site-list.sh
```

### Site deploy, releases, logs (every runtime)

Deploy, Rollback and env groups are done in the panel (site page). From SSH you can re-run a release that already has a plan (changing `dpanel.yml` needs the panel):

```bash
sudo dpanel site-releases shop.example.com            # id, status, commit / tag
sudo dpanel site-deploy shop.example.com <release>    # deploy that plan again
sudo dpanel site-rollback shop.example.com <release>  # switch back to a kept release

# Logs
tail -f /opt/stack/logs/node/site-deploy-shop-example-com.log   # last deploy (panel log viewer)
ls /opt/stack/logs/sites/shop-example-com/                       # deploy-<release>.log, cron.log
sudo bash /opt/stack/infra/scripts/site-app-logs.sh shop.example.com   # containers of the active release
```

Do not run `dpanel site-deploy` while a deploy started from the panel is running. Which runtime to choose, `dpanel.yml` reference and troubleshooting: panel → **Help**.

### Wildcard subdomains and custom store domains

Configured in the panel under **Websites → site → Public domains**. Stored in:

`/opt/stack/data/panel/site-routing/<slug>.json`  
(`<slug>` = domain with `.` → `-`, e.g. `shop.example.com` → `shop-example-com`)

```bash
# Show routing config
cat /opt/stack/data/panel/site-routing/shop-example-com.json

# Regenerate nginx vhost (wildcard + extraDomains) and reload — use after editing JSON or MongoDB sync
sudo bash /opt/stack/infra/scripts/site-routing-apply.sh shop.example.com

# Check nginx accepts the right hostnames
grep server_name /opt/stack/infra/nginx/conf.d/shop.example.com.conf

# Test nginx config
docker exec "$(docker ps -q -f name=nginx)" nginx -t
```

| Routing type | Where it is set | SSH apply |
|--------------|-----------------|----------|
| Wildcard (`*.base.com`, `shop.base.com`) | Panel → Public domains → **Base domain**, or edit `wildcardBase` in `site-routing/*.json` | `site-routing-apply.sh` (every Deploy also rewrites the vhost) |
| Custom merchant domains | App / MongoDB → `POST /api/internal/routing-reconcile` (awaits nginx) or `npm run sync:dpanel-routing` | Internal API waits for `site-routing-apply.sh`; SSH apply still works |

Sync custom domains from inside the site container (Node app with `sync:dpanel-routing` in `package.json`; the Node runtime also runs it after each deploy). The app needs a **Read & Write** key of this site in env group `app` and Internal API turned on (site → Integrations):

```bash
# Container name: dpsite-<ns>-app-<blue|green> (see: docker ps --filter label=dpanel.site=shop.example.com)
docker exec -it "$(docker ps -q --filter label=dpanel.site=shop.example.com --filter label=dpanel.service=app | head -n1)" npm run sync:dpanel-routing
sudo bash /opt/stack/infra/scripts/site-routing-apply.sh shop.example.com
```

DNS (Cloudflare): for wildcard base `dutabi.com`, add proxied **A** records `@`, `*`, and usually `www` → VPS IP. Variables such as `HUB_BASE_DOMAIN` / `ADMIN_HOST` go into an env group — save with **Apply now** (no rebuild).

### Remove a site

```bash
sudo dpanel site-remove shop.example.com
# or
sudo bash /opt/stack/infra/scripts/site-delete.sh shop.example.com
```

## SSL

Use **Cloudflare** (or similar) in front of the VPS — nginx listens on HTTP only (port 80 for domains; port 8443 for direct IP panel access).

## Stack layout

```
/opt/stack/
├── compose.yml
├── .env
├── CREDENTIALS.txt
├── panel/              # panel source
├── apps/<domain>/      # each website
├── compose.d/sites/    # generated compose of each site (do not edit)
├── data/panel/         # auth, sites registry, releases, encrypted env groups
├── data/sites/         # volumes declared in dpanel.yml
└── infra/              # nginx, docker, scripts
```

Details: [AGENTS.md](./AGENTS.md) (or `agents.md` on case-sensitive systems).

## API Keys (machine auth)

Panel UI: **Settings → API Keys**, or site page → **Integrations → Site API key**. Every key belongs to **one website** and only works for that site.

| Permission | Allows |
|---|---|
| **Read** | `GET /api/sites/check` |
| **Read & Write** | check + `POST /api/internal/routing-domains` / `routing-reconcile` for its own site |
| **Deploy** | only `POST /api/sites/<its domain>/deploy` (CI) |

- Secret is shown **once** at creation. Apps: put `DPANEL_API_BASE_URL=http://dpanel:3000`, `DPANEL_API_KEY`, `DPANEL_API_SECRET` in an env group of the site (service needs `networks: [dpanel-api]`; admin turns on Internal API). CI: store key + secret as CI secrets.
- Request headers: `x-dpanel-api-key`, `x-dpanel-api-secret`. A key of another site → **403**.
- Failed auth is limited to about **1 request/second per IP**; valid credentials are not rate-limited.
- `GET /api/sites/check?domain=example.com` → `{ "available": true|false }` (any site's Read key may ask; exact hostname match across site domains / extraDomains / wildcard apex+www).
- **Upgrading from an older dpanel:** keys without a site are deleted by `dpanel update`. Create a new key per site and update the app's env group.

Details: [docs/api-keys.md](./docs/api-keys.md).

Legacy `DPANEL_INTERNAL_SECRET` / `x-dpanel-internal` are removed.

## Uninstall

```bash
sudo bash /opt/stack/infra/scripts/uninstall.sh
# type YES to confirm
```

## License

MIT (see repository).
