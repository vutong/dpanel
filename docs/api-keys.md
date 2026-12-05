# API Keys & host check

Every API key belongs to **exactly one website** (`siteDomain`) and only works for that site
(docs/runtimes/isolation.md §3). Keys without a site are ignored by the panel and deleted by `dpanel update`.

## Panel UI

**Settings → API Keys**, or site page → **Integrations → Site API key** (creates a key for that site and shows the env lines).

| Column | Behavior |
|--------|----------|
| API Key | Masked; eye toggles reveal |
| API Secret | Never shown again after create |
| API Label | Pencil → inline edit → check to save |
| Site | Website the key belongs to (chosen at create, required) |
| Permission | Read Only, Read & Write, or Deploy (set at create) |
| Action | Icon pencil / trash only |

Create opens a modal (website + permission); after create, copy key, secret, and the env lines.

## Permissions

| Permission | Allows | Notes |
|---|---|---|
| `read` | `GET /api/sites/check` | |
| `read_write` | everything `read` allows + routing endpoints of **its own site** | includes `read` |
| `deploy` | only `POST /api/sites/<its domain>/deploy` | separate; does not include `read` (decision-log Q4) |

A valid key used for another site → **403** (never 404, so keys cannot probe which sites exist).

## Machine API

Headers: `x-dpanel-api-key`, `x-dpanel-api-secret`

| Endpoint | Min permission | Site check |
|----------|----------------|------------|
| `GET /api/sites/check?domain=` | read | none — any site's key may ask (answer is only `available`) |
| `POST /api/internal/routing-domains` | read_write | `siteDomain` in body must be the key's site |
| `POST /api/internal/routing-reconcile` | read_write | `siteDomain` in body must be the key's site |
| `POST /api/sites/:domain/deploy` | deploy | `:domain` must be the key's site. Body `{ "tag"?: "<image tag>", "ref"?: "<commit sha>" }` → `202` |

`routing-domains` / `routing-reconcile` **đợi** `site-routing-apply.sh` (nginx vhost + reload) rồi mới `ok`. Fail apply → HTTP 500 (`Routing saved but nginx reload failed: …`), không trả thành công khi `00-default-404.conf` vẫn bắt hostname. Response có `applied`, `extraDomains`, `serverNames`.

`GET /api/sites/check` chỉ đọc occupancy JSON — **không** chứng minh nginx live.

Availability is **exact** match on site primary domain, `extraDomains`, wildcard base, or `www.{wildcardBase}` — not every host under `*.wildcardBase`.

Wrong credentials: ~1 request/second per IP (shared with GitHub webhook signature failures). Valid credentials: unlimited.

Storage: `/opt/stack/data/panel/api-keys.json` (mode 0600, secrets bcrypt-hashed). Purging a website deletes its keys.

## App (inside a site)

Put the lines into an env group of the site (site page → **Env groups**), not into a file in the repo:

```env
DPANEL_API_BASE_URL=http://dpanel:3000
DPANEL_API_KEY=dpk_...
DPANEL_API_SECRET=...
```

The service must list `networks: [dpanel-api]` in `dpanel.yml` (the Node runtime does this itself) and the admin
must turn on **Internal API** (site page → Integrations). The Node runtime also sets `DPANEL_SITE_DOMAIN`.

## CI deploy

```bash
curl -fsS -X POST "https://<panel-domain>/api/sites/app.example.com/deploy" \
  -H "x-dpanel-api-key: $DPANEL_API_KEY" -H "x-dpanel-api-secret: $DPANEL_API_SECRET" \
  -H 'content-type: application/json' -d "{\"tag\":\"$GITHUB_SHA\"}"
```

## Upgrading

Keys created before keys were bound to sites (for example the key used by Winior Platform) are deleted by
`dpanel update`. Create a new key for each site and update the app's env group.

## Manual verify checklist

1. Create Read & Write key for site A; secret only on create screen.
2. Wrong secret spam → throttled; correct secret not throttled.
3. Read Only key can check; routing returns 403.
4. Key of site A calling routing for site B → 403.
5. Deploy key: `POST /api/sites/<A>/deploy` → 202; same key on `/api/sites/check` → 403; on site B → 403.
6. Occupied host → `available: false`; free hub subdomain under wildcard → `true`.
7. App with credentials blocks create when host taken; merchant sees generic "name taken".
