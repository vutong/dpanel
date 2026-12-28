# dpanel — Kiến trúc & vận hành

Bootstrap Docker stack trên Ubuntu 24.04 LTS + **control panel Nuxt** (`panel/`).

> Domain trong tài liệu (`*.example.com`) **chỉ là ví dụ**. Khi triển khai thật, dùng domain của bạn trong panel hoặc `.env`.

## Kiến trúc

```
Ubuntu 24.04 LTS
└── Docker Engine
    ├── docker-compose stack (/opt/stack, compose.yml)
    │   ├── nginx (reverse proxy + phpMyAdmin /mariadb/)
    │   ├── dpanel (Nuxt SSR — control panel)
    │   ├── mariadb
    │   ├── phpmyadmin
    │   ├── redis
    │   ├── cache-collector
    │   └── scheduler (cron của các site)
    └── mỗi site có container: compose project dpsite-<slug> (compose.d/sites/<slug>.yml, do panel sinh)
        └── dpsite-<slug>-<service>-<blue|green>   (PHP: dpsite-<slug>-php)
```

**SSL:** Cloudflare phía trước (vd `https://dpanel.example.com` → origin :80). Nginx HTTP only. Port **80**: host lạ → **404**; panel chỉ `server_name` = `PANEL_DOMAIN`. Port **8443**: panel qua IP (`http://<ip>:8443`) — không publish :80/:8080 cho IP trần.

## Bootstrap

```bash
curl -fsSLO https://raw.githubusercontent.com/vutong/dpanel/main/install.sh
sudo bash install.sh
```

Installer (`install.sh` v1.0.0):

1. Preflight (Ubuntu 24.04, RAM, disk, ports)  
2. Panel domain + email + password (or `DPANEL_NONINTERACTIVE=1`)  
3. Wait for apt lock; skip `dist-upgrade` by default (`DPANEL_FULL_UPGRADE=1` to enable)  
4. Clone repo → `/opt/stack`, build panel, `docker compose up`  
5. Health check, write `/opt/stack/CREDENTIALS.txt`, symlink `dpanel` CLI  

**CLI:** `dpanel status | health | update-panel | snapshots | rollback [id] | credentials | logs`

## Cấu trúc thư mục

### Repo GitHub (`dpanel/` — phát triển)

```
dpanel/
├── install.sh                 # Entry point cài VPS (hỏi domain, email, mật khẩu)
├── compose.yml                # Docker stack chính
├── README.md
├── AGENTS.md
├── .gitignore
│
├── panel/                     # Mã nguồn control panel (Nuxt 3)
│   ├── package.json
│   ├── nuxt.config.ts
│   ├── app.vue
│   ├── assets/css/
│   ├── layouts/
│   ├── pages/
│   │   ├── index.vue
│   │   ├── login.vue
│   │   ├── websites/
│   │   │   ├── index.vue
│   │   │   └── create.vue
│   │   └── databases/
│   │       ├── index.vue
│   │       ├── create.vue
│   │       └── phpmyadmin.vue
│   ├── middleware/
│   ├── server/
│   │   ├── api/               # auth, websites, databases, phpmyadmin
│   │   └── utils/
│   └── node_modules/          # (local dev, không commit)
│
└── infra/
    ├── nginx/
    │   ├── nginx.conf
    │   └── conf.d/
    │       ├── .gitkeep
    │       ├── 00-panel.conf      # sinh lại bởi nginx-reload.sh
    │       └── 00-panel.conf (/mariadb/ → phpMyAdmin)
    ├── docker/
    │   ├── node/                  # image của PANEL (không phải site Node)
    │   │   ├── Dockerfile
    │   │   └── runtime/
    │   │       ├── entrypoint.sh
    │   │       └── node-env-bridge.sh
    │   ├── presets/
    │   │   ├── node/Dockerfile    # runtime node của site (Node 22, npm ci, npm run build)
    │   │   └── php/               # runtime php của site (php-fpm 8.3, mỗi site 1 container)
    │   ├── scheduler/Dockerfile   # container cron
    │   └── collector/
    └── scripts/
        ├── _helpers.sh            # vhost, site registry, …; source _runtime.sh
        ├── _runtime.sh            # release, compose, network, build lock, health check
        ├── lib/
        │   ├── dpanel_runtime.py  # state / plan / compose helper
        │   └── site-secrets.mjs   # giải mã env group → override compose tạm
        ├── site-create.sh
        ├── site-git-sync.sh
        ├── site-deploy.sh
        ├── site-rollback.sh
        ├── site-network-ensure.sh
        ├── site-resources-apply.sh
        ├── site-delete.sh
        ├── site-restore.sh
        ├── site-purge-expired.sh
        ├── scheduler.py
        ├── db-*.sh
        ├── nginx-reload.sh
        ├── backup.sh
        └── cleanup.sh
```

### Trên VPS sau `install.sh` (`/opt/stack/`)

```
/opt/stack/
├── install.sh                 # Bản copy từ repo
├── compose.yml
├── compose.d/
│   └── sites/<slug>.yml       # mỗi site có container → 1 file (panel sinh, JSON), vd: sites/app-example-com.yml
├── .env                       # Mật khẩu DB, Redis, PANEL_DOMAIN, …
│
├── panel/                     # Mã nguồn panel (để build lại)
│   ├── package.json
│   ├── nuxt.config.ts
│   ├── pages/ …
│   └── server/ …
│
├── apps/                      # Mọi website — upload nằm TRONG từng project
│   │
│   ├── panel.example.com/     # Control panel (build Nuxt)
│   │   ├── package.json
│   │   ├── node_modules/
│   │   └── .output/
│   │       └── server/index.mjs
│   │
│   ├── blog.example.com/      # Ví dụ PHP — WordPress
│   │   ├── .gitkeep           # (nếu chưa clone GitHub)
│   │   ├── public/            # hoặc root WP tùy cấu trúc repo
│   │   ├── wp-content/
│   │   │   └── uploads/       # WordPress tự quản upload
│   │   └── …
│   │
│   ├── shop.example.com/      # Ví dụ PHP — Laravel
│   │   ├── public/            # nginx document root
│   │   │   └── index.php
│   │   ├── storage/
│   │   │   └── app/public/    # upload / media Laravel
│   │   └── …
│   │
│   └── app.example.com/       # Ví dụ Node SSR site
│       ├── package.json
│       ├── public/              # static / file tùy app
│       ├── .output/
│       └── …
│
├── data/
│   ├── panel/
│   │   ├── auth.json          # email + password hash (install.sh)
│   │   ├── sites.json         # danh sách site từ panel
│   │   ├── api-keys.json      # mỗi key gắn 1 site
│   │   ├── site-runtime/      # <slug>.json (release, màu) + <slug>/plans, settings, cron, pending
│   │   ├── site-env/<slug>/   # env group *.env.enc (mã hóa bằng DPANEL_SECRETS_KEY)
│   │   └── site-routing/      # public domains
│   ├── sites/<slug>/volumes/  # volume khai báo trong dpanel.yml
│   ├── db-imports/        # file .sql / .sql.gz upload để import (<id>.data + .json + .log)
│   ├── mariadb/
│   │   └── volume/            # dữ liệu MySQL persistent
│   └── redis/
│       ├── persistence/
│       └── dump/
│
├── infra/                     # Giống repo (nginx, docker, scripts)
│   ├── nginx/
│   │   ├── nginx.conf
│   │   └── conf.d/
│   │       ├── 00-panel.conf
│   │       ├── 00-panel.conf
│   │       ├── blog.example.com.conf
│   │       └── app.example.com.conf
│   ├── docker/
│   │   ├── node/
│   │   └── presets/
│   └── scripts/
│
└── logs/
    ├── nginx/
    │   ├── access.log
    │   └── error.log
    ├── node/                  # log thao tác site: site-deploy-<slug>.log, site-rollback-…
    ├── sites/<slug>/          # deploy-<release>.log, cron.log
    ├── mariadb/
    └── redis/
```

### Quy ước đặt tên

| Thành phần | Quy tắc |
|------------|---------|
| Thư mục site | `apps/<domain>/` — domain thật, vd `shop.mydomain.com` |
| Nginx vhost | `infra/nginx/conf.d/<domain>.conf` |
| Site có container | `compose.d/sites/<slug>.yml`, project `dpsite-<ns>`, container `dpsite-<ns>-<service>-<blue\|green>`, image `dpsite/<ns>-<service>:<release>`. `<slug>` = domain đổi `.` → `-`; `<ns>` = slug rút gọn ≤ 18 ký tự (`nameSlugFor`) |
| Network site | `dpsite-<ns>-<color>` (release), `dpsite-<ns>-db` (Database access), `dpanel-api` (Internal API) |
| Upload | **Không** có `data/uploads/` — mỗi framework tự quản trong `apps/<domain>/` |
| Panel | Luôn 1 domain riêng → `apps/<PANEL_DOMAIN>/` |

## Quy ước cho agent

- Tên dự án: **dpanel** (không còn ubuntu-docker).
- Entry point duy nhất cho VPS: `install.sh`.
- Panel API gọi script trong `infra/scripts/` — không shell tùy ý từ UI.
- Hub multi-store: app Node có `npm run sync:dpanel-routing` → hook `postDeploy` của preset Node chạy script sau khi release mới đã nhận traffic, reconcile `extraDomains` từ MongoDB (`POST /api/internal/routing-reconcile` với API key gắn site; **await** `site-routing-apply.sh`, không detached). Mỗi lần đổi vhost (`site_write_vhost`) ghi lại wildcard + extraDomains. Wildcard chỉ cấu hình ở panel (globe), không qua sync script.
- **Runtime site** (`node`, `php`, `docker`, `compose`, `image`, `static`): danh sách ở `panel/utils/runtimes.ts`. Mọi site đi qua cùng quy trình Deploy (build → health check → đổi vhost → giữ 3 release cũ để Rollback). Không còn Rebuild / Update from Git.
- Site PHP: nginx → php-fpm riêng của site (`dpsite-<ns>-php`, bind mount `apps/<domain>`). Document root chọn lúc Deploy (`plan.ts` `phpPresetPlan` → `plan.phpDocRoot` → state `activeDocRoot` → vhost): `apps/<domain>/public` nếu repo có `public/` (có `index.php`, hoặc gốc không có `index.php`), ngược lại gốc `apps/<domain>` (chặn dotfile, `vendor/`, `node_modules/`, `composer.*`, `package*.json`). Repo **không** cần tạo `public/`; site có GitHub không được tạo sẵn `public/` (git-sync chỉ chấp nhận thư mục rỗng hoặc chỉ có thư mục rỗng/`.gitkeep`). Không còn service `php-fpm` dùng chung.
- Site Node: build image từ `infra/docker/presets/node`, nhóm biến `app`.
- **`.env` của repo luôn được nạp** cho mọi service build từ repo (Node preset, service có `build` trong `dpanel.yml`) như khi chạy local: panel đọc `apps/<domain>/.env` lúc deploy, lưu mã hóa trong plan của release; thứ tự `.env` < env group < biến preset. Không áp dụng cho image pull từ registry và PHP (PHP tự đọc `.env` trên đĩa). Chi tiết: `docs/runtimes/isolation.md` §4.1.
- `dpanel.yml` trong repo người dùng là dữ liệu **không tin cậy**: panel kiểm tra (`server/utils/runtime/manifest.ts`) rồi tự sinh compose; không bao giờ chạy `docker-compose.yml` của người dùng.
- **Repo GitHub private:** deploy key SSH chỉ đọc cho mỗi site (`settings.json` → `deployKey`, private key mã hóa); form Create lấy key trước khi có site (nháp theo repo ở `data/panel/deploy-key-drafts.json`, Create chuyển sang site), Detect đọc repo qua `repo-probe.sh`, không bao giờ nhập / lưu GitHub token. Repo public đi HTTPS không credential. Host key GitHub ghim ở `infra/scripts/lib/github_known_hosts`. Chi tiết: `docs/runtimes/deploy.md` §1.
- Biến môi trường của site: env group mã hóa trong `data/panel/site-env/<slug>/`; khóa `DPANEL_SECRETS_KEY` trong `.env` (mất khóa = mất secret).
- **Upload:** không có `data/uploads/` — mỗi site tự quản trong `apps/<domain>/` (WordPress: `wp-content/uploads`, Laravel: `storage/app/public`). Runtime có build (node, docker, compose, image) chạy từ image: file app ghi trong container mất ở lần deploy sau — cần giữ thì khai báo `volumes` trong `dpanel.yml` (`data/sites/<slug>/volumes/`). Xem decision-log Q6.
- Mật khẩu nhạy cảm chỉ trong `.env`, `data/panel/auth.json` và `data/panel/users.json` (hash bcrypt).
- **MariaDB:** panel không dùng MySQL (`sites.json`, `auth.json`). MariaDB dùng được cho mọi runtime có container khi site bật **Database access** (network `dpsite-<ns>-db`, host `mariadb`; mỗi DB bắt buộc gắn 1 website — `siteDomain` trong `databases.json`); xóa website → soft-delete 24h rồi purge (DB/user liên kết giữ đến lúc xóa vĩnh viễn). **Không** tạo database/user mặc định `dpanel` khi cài mới.
- **Website delete:** soft 24h (`pendingDeleteAt`) — offline nginx/container, có Restore; hết hạn hoặc Delete forever → purge sạch như trước.
- **`dpanel update` có rollback:** script cài sẵn chỉ clone rồi chạy `update.sh` vừa tải; bản đó chụp snapshot `data/update-backups/<id>/` (code stack, `.env`, `compose.d/`, panel đã build bằng hardlink, `api-keys.json`/`version.json`/`site-env/`, image đang chạy tag `dpanel-rollback/<service>:<id>`) **trước** khi rsync. Lỗi ở bất kỳ bước nào sau đó, Ctrl-C/SSH rớt, hoặc panel không trả `/api/ping` qua nginx ở cuối → `rollback.sh` (bản copy trong snapshot) khôi phục, exit 3 (exit 4 nếu rollback cũng lỗi). Giữ 3 snapshot hoàn chỉnh mới nhất (`KEEP_BACKUPS` trong `update.sh`; snapshot dở bị xóa); rollback xóa image do bản lỗi build; tay: Dashboard → **Rollback** (chỉ owner/admin, hiện khi có ≥ 1 snapshot; modal liệt kê ngày, version, dung lượng, Rollback / Delete; `panel-rollback.sh` → container tách rời → `panel-rollback-host.sh`; dùng chung status + log với Update, `op: "rollback"`) hoặc `sudo dpanel rollback [id]`. Rollback tay đặt `DPANEL_ROLLBACK_KEEP_SITES=1`: giữ nguyên `.env`, `compose.d/`, vhost, `api-keys.json`, `site-env/` hiện tại (site/key tạo sau snapshot không mất) rồi chạy `nginx-reload.sh` của bản cũ; rollback tự động khi update lỗi thì khôi phục hết. Thêm bước update mới mà sửa file ngoài danh sách trên thì phải bổ sung vào snapshot (`take_snapshot`) và `rollback.sh`. Site container (`dpsite-*`), `apps/<domain>`, DB không thuộc snapshot (update không đụng).
- **Import database** (Databases → Import database): upload chia chunk 16 MB (dưới giới hạn nginx 64m / Cloudflare 100 MB) vào `data/db-imports/` (`server/utils/db-imports.ts`); import chạy nền `infra/scripts/db-import.sh` = `mariadb -u root <db> < file` (stream qua `lib/db_import_stream.py`, tự gunzip, ghi progress), mật khẩu root chỉ nằm trong container mariadb. Mỗi lúc 1 import; file upload dở cùng tên + size thì resume.
- **Cloudflare Tunnel** (Settings → Tunnels): `install.sh` / `dpanel update` cài `cloudflared` trên host nếu chưa có (`DPANEL_SKIP_CLOUDFLARED=1` để bỏ qua). Thêm tunnel = e-mail Cloudflare (chỉ để phân biệt account) + token (chấp nhận cả dòng `cloudflared service install <token>`). Mỗi tunnel 1 unit systemd `dpanel-tunnel-<tunnel-uuid>.service` (`cloudflared --no-autoupdate tunnel run`, `TUNNEL_TOKEN` trong `/etc/cloudflared/dpanel/<uuid>.env`, root 0600) → chạy song song nhiều tunnel; token **không** lưu trong `data/`. Registry `data/panel/tunnels.json` (id, email, accountTag). Script: `host-tunnel.sh` (panel → chroot) → `host-tunnel-host.sh` (install/status/add/remove/restart/logs/set-catchall/check-catchall). **Catch-all rule** nằm trên Cloudflare, token tunnel không sửa được: nút **Set Rule** (hoặc ô tùy chọn khi thêm tunnel) nhận Cloudflare API token (quyền Account → Cloudflare Tunnel → Edit), dùng một lần, **không lưu** → `lib/tunnel_catchall.py` đặt catch-all = `http://127.0.0.1:80` (GET rồi PUT cả config, giữ nguyên các rule khác). `dpanel update` chỉ đọc catch-all từ journal của cloudflared và cảnh báo nếu sai. Public hostname trong Cloudflare trỏ `http://127.0.0.1:80` (HTTP, không HTTPS; hostname phải trùng domain site trong panel).
- **User & phân quyền** (Settings → Users): vai trò `owner` (`auth.json`, từ install.sh — không ai khác sửa được), `admin` (toàn quyền, quản lý user) và `user` (`data/panel/users.json`, 0600). User chỉ thấy các site được cấp, mỗi site một tập quyền `view / deploy / config / files / database / delete` (`server/utils/permissions.ts`). Chỉ owner/admin tạo website, tạo database, xem Help, quản lý API key (Settings → API Keys và Integrations → Site API key), đổi runtime (Change runtime), đổi Resources, bật Database access / Internal API, và dùng mọi chức năng host (Tunnels, Fail2ban, ClamAV, Update, Reboot, Users). **Mặc định từ chối:** `requireAuth` = owner/admin; route mở cho user phải gọi rõ `requireSession` / `requireSitePerm(event, perm)` / `requireDatabasePerm` / `requireAnyDatabasePerm` — thêm route mới cho user thì phải chọn quyền tương ứng. Dashboard (`/`, summary, docker stats) chỉ cho user có cờ `dashboard` trong `users.json` (`requireDashboard`); không có thì vào `/websites`. Danh sách (websites, databases, docker stats, dashboard) lọc theo quyền. Session ký `{uid, email, v}` bằng `PANEL_SESSION_SECRET` đọc từ env container **lúc chạy** (`panelSessionSecret()` trong `server/utils/session.ts`) — không để trong `runtimeConfig` (panel build không có `.env`, giá trị sẽ bị nướng cứng); thiếu ở production → không ai đăng nhập được; `sessionVersion` tăng khi đổi mật khẩu/e-mail hoặc khóa → đăng xuất ngay; quyền đọc lại mỗi request. Tạo site mới xóa quyền cũ trên cùng domain (`forgetSiteInUsers`).
- **phpMyAdmin = signon qua panel** (không còn `PMA_USER=root`): nginx `auth_request` `/mariadb/` → `/api/auth/pma-check`; nút Open → `/api/phpmyadmin/open` (vé 1 lần, 30 s) → `infra/phpmyadmin/dpanel-signon.php` đổi vé qua `POST http://dpanel:3000/api/internal/pma-redeem` (header bí mật từ `PANEL_SESSION_SECRET`; nginx trả 404 cho path này từ ngoài). Owner/admin → root; user → tài khoản `dpu_<id>` (`db-scoped-account.sh`) mật khẩu mới mỗi lần mở, chỉ `GRANT ALL` trên DB có `siteDomain` thuộc site user có quyền `database`. Xóa DB / đổi quyền user → drop `dpu_*`. Import do user chạy bằng tài khoản tạm `dpi_*` chỉ có DB đích, client `--sandbox --local-infile=0`; upload import có `ownerUid` (user chỉ thấy file của mình). `dpu_` / `dpi_` là tên dành riêng (db-create/db-modify từ chối). Image phpmyadmin tắt `allow_url_fopen` → `dpanel-signon.php` gọi panel bằng curl/socket, không include `config.inc.php`; file mount lẻ nên `update.sh` restart container phpmyadmin sau `up -d`.
- **Backup:** chưa triển khai — không tạo `data/mariadb/backup/`; `infra/scripts/backup.sh` là placeholder.
- Không SSL local trừ khi user yêu cầu (Cloudflare SSL phía trước; nginx stack chỉ HTTP :80).
- **Runtime đa dự án và menu Help (đã triển khai giai đoạn 0–6, chưa kiểm tra):** tài liệu ở `docs/runtimes/` (bắt đầu từ `docs/runtimes/README.md`). Triển khai liền các giai đoạn theo `docs/runtimes/implementation-plan.md`. Các quyết định D1–D10 ở mục 1 của file đó là bắt buộc. Chỗ chưa rõ thì ghi câu hỏi vào `docs/runtimes/decision-log.md`, gác lại, làm phần rõ ràng trước, cuối cùng hỏi một lần. Runtime chuyển sang `available` thì phải có nội dung Help trong cùng thay đổi (`docs/runtimes/help-menu.md`, mục "Quy tắc cập nhật").
- **Public domains** (panel → Websites → site → Public domains, mọi runtime): wildcard base + custom store domains; `data/panel/site-routing/<slug>.json`. App sync custom domain: `POST /api/internal/routing-domains` / `routing-reconcile` with headers `x-dpanel-api-key` + `x-dpanel-api-secret` (key Read & Write **gắn đúng site**: site → Integrations → Site API key; service cần `networks: [dpanel-api]` và admin bật Internal API) — **await** `site-routing-apply.sh` (không detached). Host check: `GET /api/sites/check?domain=` (JSON occupancy, không phải nginx live).

### Panel UI — quy chuẩn tái sử dụng

Nguồn sự thật duy nhất: `panel/assets/css/main.css` (tokens + class dùng chung). **Không** tự quy định font / cỡ chữ / nút / select / status theo từng trang trừ khi được yêu cầu rõ.

| Thành phần | Quy tắc |
|------------|---------|
| **Font** | `--font-sans` (UI), `--font-mono` (log/code). Body mặc định `--text-sm` (`0.8125rem`). |
| **Cỡ chữ** | `--text-xs` `0.75rem` (meta, label, Active); `--text-sm` `0.8125rem` (body/UI); `--text-md` `0.875rem`; `--text-base` `0.9375rem`; tiêu đề dùng `h1`/`h2` global. Không hard-code rem lệch scale. |
| **Nút** | Luôn `btn` + variant: `btn-primary` / `btn-ghost` (hoặc `btn-secondary`) / `btn-danger`; compact thêm `btn-sm`. Không invent class nút mới (padding/font riêng) trừ khi user yêu cầu. Icon-only: `IconButton`. |
| **Input** | `class="input"` (+ `input-sm` toolbar). |
| **Select** | `class="select"` (+ `select-sm` toolbar) — **không** dùng `input` trên `<select>`. Arrow/custom appearance đã có trong global CSS. |
| **Active** | Dùng `status-active` (chấm xanh + quầng + chữ xanh nhỏ). Inactive: `status-inactive`. Không plain text muted cho Active. |
| **Pill / badge** | Global `.pill` / `.pill-ok` / `.pill-warn` / `.badge` (+ `badge-node` / `badge-php` / `badge-pending`). |
| **Skeleton / loading** | Progressive, per-section — xem bảng dưới. |

#### Skeleton loading (bắt buộc cho mọi page / panel)

**Nguyên tắc:** layout + tiêu đề + khung section hiện ngay; **không** dùng full-page `PageLoader` để chặn cả trang khi chỉ một phần data chưa về. Phần nào xong thì hiện nội dung thật; phần còn loading giữ skeleton.

| Quy tắc | Chi tiết |
|---------|----------|
| **Class** | Dùng global `.skeleton` (+ `.skeleton-text` / `.skeleton-text-lg` / `.skeleton-line` / `.skeleton-line-sm` / `.skeleton-bar` / `.skeleton-block` / `.skeleton-row`) trong `main.css`. Không invent shimmer/spinner riêng cho chỗ trống dữ liệu. |
| **Theo section** | Mỗi khối độc lập (stat card, bảng, chart, sidebar metrics, log viewer, modal body…) có skeleton riêng. Nhiều `useFetch` / poll → phần A xong hiện A, phần B vẫn skeleton. |
| **Không block toàn trang** | Tránh `v-if="pending"` bọc cả page bằng `PageLoader`. Chỉ `PageLoader` khi thật sự không có layout thay thế (vd. redirect auth check rất ngắn) — ưu tiên skeleton. |
| **Lần đầu vs refresh** | Skeleton khi section đang fetch (`pending` / `loading`), **kể cả user refresh / `refresh()` / đổi filter** — tránh cảm giác “đứng im”. Không giữ UI cũ im lặng lúc chờ. **Ngoại lệ poll nền:** stats dashboard (stream mỗi giây) và dashboard Security interval — giữ số liệu cũ, không flash skeleton mỗi tick. |
| **Empty vs loading** | Loading / refreshing → skeleton. Xong + rỗng → empty state (text muted), **không** để skeleton vĩnh viễn. |
| **Modal / drawer** | Hiện khung modal + title ngay; body skeleton đến khi fetch xong. |
| **Dashboard mẫu** | `pages/index.vue` + `DockerStatsPanel` + `SecurityDashboardPanel` — làm theo pattern này khi thêm page mới. |

Khi thêm UI mới: ưu tiên class global trước; chỉ scoped CSS cho layout trang (grid, spacing), không copy lại style control.

### Số liệu dashboard & cache collector (v7)

```
stats-sampler (trong panel) → /proc + cgroup v2, giữ trong RAM → SSE /api/docker/stats/stream (+ GET /api/docker/stats dự phòng)
cache-collector (Docker) → ghi security.json + disk-usage.json, chạy site-purge
panel dashboard GET      → /api/dashboard/security đọc cache
panel nghiệp vụ GET      → shell / registry trực tiếp (websites, databases, fail2ban, clamav, …)
panel POST                 → ghi meta.json (presence, opRunning, pendingForce) + registry JSON
```

| File | Owner | Nội dung |
|------|-------|----------|
| `data/panel/cache/meta.json` | panel | `sections`, `opRunning`, `pendingForce`, `diskTestActive` |
| `data/panel/cache/collector-state.json` | collector | `collectorLastRun` |
| `data/panel/cache/disk-usage.json` | collector | Dung lượng `apps/ data/ logs/ infra/ panel/` (30 phút khi mở dashboard, 6 giờ khi không). `disk-usage.sh` ghi lại file sau **mỗi** thư mục; đo bằng **một** lệnh `du` để hardlink của snapshot không bị tính 2 lần |
| `data/panel/cache/.collector-heartbeat` | collector | Healthcheck của container |
| `data/panel/cache/security.json` | collector | Fail2ban + ClamAV summary (dashboard) |

**Quy tắc của bộ lấy mẫu** (`server/utils/stats-sampler.ts`, parser thuần ở `stats-parse.ts`)

- Request **không bao giờ** kích hoạt việc đo: chỉ đọc mẫu mới nhất. 1 giây/mẫu khi có người xem, 5 giây khi không; giữ 5 phút lịch sử cho biểu đồ.
- Không chạy tiến trình con (`docker stats`, `du`, bash, python) trong bộ lấy mẫu. Việc chậm để cho collector.
- CPU host = chênh lệch `/proc/stat` giữa hai mẫu (không dùng loadavg). CPU container = % của **một** core như `docker stats` (có thể > 100).
- Phần cứng (`server/utils/hardware.ts`): CPU nhân / luồng, RAM lắp đặt, loại ổ. Mục Disk là filesystem chứa `/opt/stack`, **không** phải cả ổ (LVM có thể còn chỗ chưa cấp).
- Tên container trên dashboard là **tên hiển thị** (`server/utils/container-label.ts`: `shop.com`, `Control panel`…; site có từ 2 service trở lên mới thêm tên service: `shop.com · worker`); tên Docker giữ nguyên, hiện ở dòng nhỏ bên dưới. Thêm service vào `compose.yml` thì thêm nhãn ở đó.
- Cần mount `/sys/fs/cgroup:/host/cgroup:ro` ở service `dpanel`; thiếu thì CPU/RAM container hiện "—".
- Stream lọc container theo quyền (`stats-scope.ts`), kiểm tra lại session mỗi 10 giây, tự đóng sau 10 phút (trình duyệt nối lại).
- Job của collector chạy nền song song; khóa ở `data/panel/cache/.collector.lock/<job>`, dọn khi container khởi động.

**Env vận hành**

| Biến | Mặc định | Ý nghĩa |
|------|----------|---------|
| `DPANEL_CACHE_READ=0` | (unset=on) | Dashboard security gọi shell trực tiếp thay vì đọc cache |
| `DPANEL_COLLECTOR=inline-full` | — | Dev: security inline, không cần cache-collector |
| `DPANEL_CACHE_SECURITY_INTERVAL_IDLE_MS` | 300000 | Chu kỳ kiểm tra Fail2ban/ClamAV khi không ai mở panel (đang mở dashboard: 60 giây) |
| `DPANEL_CACHE_STALE_FALLBACK_SEC` | 420 | Dashboard security fallback shell khi stale; phải lớn hơn chu kỳ trên |
| `DPANEL_OP_RUNNING_MAX_MS` | 1800000 | Auto-clear `opRunning` kẹt |
| `DPANEL_OP_RUNNING_GRACE_MS` | 120000 | Grace trước khi clear opRunning |

**Sự cố thường gặp**

- Collector unhealthy: `docker compose ps cache-collector`, `docker logs …-cache-collector`, `bash infra/scripts/cache-collector-health.sh`
- CPU/RAM không cập nhật: `docker logs …-nuxt | grep stats-sampler`, `GET /api/internal/cache-status` (`statsAgeSec`)
- Security / dung lượng thư mục cũ: kiểm tra `meta.json` `opRunning`; **Clean Job** trên dashboard hoặc `dpanel health --fix`
- Rollback cache: set `DPANEL_CACHE_READ=0` trong `.env`, `docker compose restart dpanel`
- Multi-tab: stats — mỗi tab đang hiện 1 stream, tab ẩn ngắt; security — chỉ leader tab poll API; follower nhận qua BroadcastChannel (`useLeaderPoll`)

**CLI:** `dpanel health` kiểm tra cache-collector; `GET /api/internal/cache-status` (auth) cho debug chi tiết.
