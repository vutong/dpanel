# Kiến trúc: Site và Runtime

## 1. Hai lớp

| Lớp | Gồm | Ghi chú |
|---|---|---|
| **Site** | Domain, wildcard, `extraDomains`, resources, env, suspend, soft delete, logs, file manager, ClamAV, database MariaDB gắn với site | Đã có, giữ nguyên. Đã bỏ các chỗ giới hạn "chỉ cho Node" (`assertNodeSite`), thay bằng `assertSiteHasHttpService` / `assertSiteHasContainers` |
| **Runtime** | Cách biến code thành thứ chạy được: build gì, chạy service nào, cổng nào, health check ra sao | Mở rộng từ `node` và `php` thành nhiều loại |

Phần Site chỉ cần biết hai điều của mỗi site:

- **upstream công khai**: tên container và cổng mà nginx chuyển request vào;
- **trạng thái**: đang chạy, đang deploy, lỗi, tạm dừng.

Mọi runtime đều trả lời được hai điều này, nên nginx, routing, Cloudflare, resources dùng chung một đường.

## 2. Các loại runtime

| Runtime | Dùng cho | Build | Chạy | Giai đoạn |
|---|---|---|---|---|
| `node` | Nuxt, Nitro | Build image từ Dockerfile preset `infra/docker/presets/node` (Node 22, `npm ci`, `npm run build`, chạy user `node`) | `node .output/server/index.mjs`, cổng 3000, nhóm biến `app` | 6 (làm lại) |
| `php` | Laravel, WordPress | Image preset `infra/docker/presets/php` (build một lần, dùng chung image) | Mỗi site một container php-fpm `dpsite-<slug>-php`, bind mount `apps/<domain>`, root `apps/<domain>/public` nếu repo có `public/`, ngược lại `apps/<domain>` (chọn lúc Deploy: `plan.phpDocRoot`). Deploy tạo lại container (gián đoạn ngắn, không blue/green) | 6 (làm lại) |
| `docker` | Một service bất kỳ: Go, Python, Rust, Java, Next.js... | `docker build` từ Dockerfile trong repo | Container từ image vừa build | 1 |
| `compose` | Nhiều service: api, web, worker | Build từng service | Một service công khai, các service còn lại chỉ dùng nội bộ | 2 |
| `image` | Image đã build sẵn (GHCR, Docker Hub) | Không build trên VPS | Pull rồi chạy | 4 |
| `static` | HTML, SPA, tài liệu | Tùy chọn (`npm run build`) | nginx phục vụ thẳng thư mục, không có container | 5 |

**`compose` không phải là `docker-compose.yml` của người dùng.** Đây là tên runtime cho manifest nhiều service. Panel đọc `dpanel.yml`, kiểm tra, rồi **tự sinh** file compose. Lý do: file compose tự viết cho phép `privileged`, mount `/var/run/docker.sock`, mount thư mục host, publish cổng host, tức là chiếm được cả VPS.

## 3. Mô hình dữ liệu

### 3.1. `data/panel/sites.json` (mở rộng, tương thích ngược)

```ts
type SiteRuntime = 'node' | 'php' | 'docker' | 'compose' | 'image' | 'static'

type SiteRecord = {
  domain: string
  runtime: SiteRuntime          // site cũ chỉ có 'node' | 'php', vẫn hợp lệ
  githubUrl?: string
  branch?: string               // mới; không có thì dùng nhánh mặc định của repo
  createdAt?: string
  pendingDeleteAt?: string | null
  suspendedAt?: string | null
}
```

- Đọc `runtime` lạ (không thuộc union) thì báo lỗi rõ ràng cho site đó, không làm hỏng cả danh sách.
- `panel/utils/runtimeLabel.ts` thêm nhãn cho runtime mới. Badge dùng class `badge-<runtime>` trong `main.css` (thêm class mới, giữ `badge-node`, `badge-php`).

### 3.2. `data/panel/site-runtime/<slug>.json` (mới)

Trạng thái deploy của site dùng runtime mới (`docker`, `compose`, `image`, `static`). Cùng kiểu với `site-resources/` và `site-routing/`. Ghi bằng `writeRegistryAtomic`.

```json
{
  "version": 1,
  "activeRelease": "20261204-153000-a1b2c3d",
  "activeColor": "blue",
  "releases": [
    {
      "id": "20261204-153000-a1b2c3d",
      "commit": "a1b2c3d",
      "color": "blue",
      "status": "active",
      "createdAt": "2026-12-04T15:30:00Z",
      "images": { "api": "dpsite/app-example-com-api:20261204-153000-a1b2c3d" },
      "plan": "plans/20261204-153000-a1b2c3d.json"
    }
  ]
}
```

- `status`: `building` | `starting` | `active` | `previous` | `failed`.
- Giữ tối đa **3** release `previous` để rollback. Release cũ hơn: xóa image và plan.
- `plan` trỏ tới bản manifest đã kiểm tra và chuẩn hóa (`data/panel/site-runtime/<slug>/plans/<release>.json`). Script deploy chỉ đọc file plan này, không đọc YAML.

### 3.3. Nhóm biến môi trường

- Lưu ở `data/panel/site-env/<slug>/<group>.env.enc`: ngoài thư mục code, git pull không đụng tới, nginx không phục vụ được.
- Luôn mã hóa thành `<group>.env.enc`. Chi tiết ở [isolation.md](./isolation.md).
- `.env` ở gốc repo được nạp cho mọi service build từ repo, ở mức ưu tiên thấp nhất (dưới nhóm biến). Chi tiết ở [isolation.md](./isolation.md) §4.1.
- Theo runtime:
  - Node dùng `.env` của repo + nhóm `app`.
  - PHP vẫn đọc file cấu hình của chính app (`.env` của Laravel, `wp-config.php`) trong `apps/<domain>/`, vì đó là cách framework PHP hoạt động.

## 4. Đặt tên

`<slug>` theo quy ước hiện có: domain đổi `.` thành `-` (hàm `site_slug` trong `_helpers.sh`, `domainSlug` trong panel).

| Thành phần | Tên | Ví dụ với `app.example.com` |
|---|---|---|
| Compose project của site | `dpsite-<slug>` | `dpsite-app-example-com` |
| File compose sinh ra | `compose.d/sites/<slug>.yml` | `compose.d/sites/app-example-com.yml` |
| Container | `dpsite-<slug>-<service>-<color>` | `dpsite-app-example-com-api-blue` |
| Image | `dpsite/<slug>-<service>:<release>` | `dpsite/app-example-com-api:20261204-153000-a1b2c3d` |
| Network của release | `dpsite-<slug>-<color>` | `dpsite-app-example-com-blue` |
| Volume | `data/sites/<slug>/volumes/<name>` | `data/sites/app-example-com/volumes/uploads` |
| Log deploy | `logs/sites/<slug>/deploy-<release>.log` | |

- `<color>` là `blue` hoặc `green`, luân phiên mỗi lần deploy. Xem [deploy.md](./deploy.md).
- File compose đặt trong thư mục con `compose.d/sites/`, vì `stack_compose` trong `_helpers.sh` gom `compose.d/*.yml` vào project chính. Site mới chạy project riêng: `docker compose -p dpsite-<slug> -f compose.d/sites/<slug>.yml`. Dừng, xóa, restart một site không đụng tới stack chính.
- Tên service trong manifest: `^[a-z][a-z0-9-]{0,30}$`. Tên container tối đa 63 ký tự. Domain quá dài thì rút gọn slug kèm 6 ký tự hash, và lưu tên thật trong `site-runtime/<slug>.json`.

## 5. Đường đi của request

```
Cloudflare → nginx :80 (server_name: domain + wildcard + extraDomains)
          → proxy_pass http://dpsite-<slug>-<public service>-<color>:<port>
          (nginx tham gia network dpsite-<slug>-<color>)

Trong một release:
  web (dpsite-...-web-blue)  ── http://api:3000 ──►  api (dpsite-...-api-blue)
  (alias "api" chỉ có trong network dpsite-<slug>-blue)

Gọi API nội bộ của dpanel (chỉ service khai báo networks: [dpanel-api]):
  api ── http://dpanel:3000/api/internal/... ──► dpanel (tham gia network dpanel-api)
```

- Vhost dùng lại đúng mẫu của `write_nginx_node_site`:
  - `resolver 127.0.0.11`;
  - `set $upstream ...` để nginx không lỗi khi container chưa chạy;
  - cùng các header proxy.
- Tách phần sinh `server_name` (wildcard, `extraDomains`) thành hàm dùng chung cho mọi runtime, rồi truyền upstream vào.
- Mỗi màu có network riêng nên alias `api` không bao giờ trỏ nhầm sang container của release khác trong lúc chuyển đổi.
- nginx có thể bị tạo lại (`docker compose up` của stack chính), khi đó mất các network đã `connect`. Vì vậy có script `site-network-ensure.sh` nối lại nginx vào network của mọi site đang chạy. Gọi script này trong `nginx-reload.sh`, `health --fix` và cuối mỗi lần deploy.

## 6. Những gì panel sinh ra cho một site

| File | Sinh bởi | Khi nào |
|---|---|---|
| `data/panel/site-runtime/<slug>/plans/<release>.json` | Panel (TypeScript), từ `dpanel.yml` đã kiểm tra | Đầu mỗi lần deploy |
| `compose.d/sites/<slug>.yml` | `site-deploy.sh`, từ file plan | Mỗi lần deploy, rollback |
| `infra/nginx/conf.d/<domain>.conf` | Hàm vhost dùng chung | Khi chuyển màu, khi đổi routing |
| `data/panel/site-runtime/<slug>.json` | Panel và `site-deploy.sh` | Theo từng bước deploy |

Nguồn sự thật duy nhất cho việc **đọc và kiểm tra manifest** là code TypeScript trong panel (`panel/server/utils/runtime/`). Script shell không phân tích YAML.
