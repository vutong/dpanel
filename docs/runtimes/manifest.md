# Đặc tả `dpanel.yml`

File đặt ở **gốc repo** của dự án. Panel đọc file này mỗi lần deploy và hiển thị lại (chỉ đọc) trên trang site. Đổi cách build hoặc chạy thì sửa file này rồi commit, không sửa trên panel.

Repo không có `dpanel.yml` thì panel tự nhận diện (mục 6).
- Site `node` và `php` không cần file này. Từ giai đoạn 6, hai runtime này dùng plan sinh từ preset ([implementation-plan.md](./implementation-plan.md), giai đoạn 6).
- Repo Node cần tùy biến thêm (cổng khác, nhiều service, cron) thì viết `dpanel.yml` với `runtime: docker` hoặc `compose`.

## 1. Cấu trúc

```yaml
version: 1                    # bắt buộc, hiện chỉ có 1
runtime: docker               # docker | compose | image | static
services: { ... }             # docker, compose, image: bắt buộc. static: không dùng
static: { ... }               # chỉ runtime static
hooks: { ... }                # tùy chọn
cron: [ ... ]                 # tùy chọn (giai đoạn 5)
```

Kiểm tra **chặt**: khóa không có trong đặc tả thì báo lỗi kèm đường dẫn khóa (ví dụ `services.api.privileged: unknown key`). Không bỏ qua im lặng.

## 2. `services.<name>`

`<name>` khớp `^[a-z][a-z0-9-]{0,30}$`. Tối đa 6 service. Runtime `docker` và `image` có đúng 1 service.

| Trường | Kiểu | Mặc định | Ý nghĩa |
|---|---|---|---|
| `build.context` | đường dẫn tương đối | `.` | Thư mục build, phải nằm trong repo |
| `build.dockerfile` | đường dẫn tương đối | `Dockerfile` | Tính từ gốc repo, phải nằm trong repo |
| `build.target` | chuỗi | không | Stage của multi-stage build |
| `build.args` | map chuỗi → chuỗi | không | Build argument, giá trị viết thẳng. Không đặt secret ở đây (giá trị nằm trong git và trong image) |
| `image` | chuỗi | không | Chỉ runtime `image`, thay cho `build`. Ví dụ `ghcr.io/owner/app-api` (tag do lần deploy quyết định) |
| `port` | số 1–65535 | bắt buộc nếu `public` | Cổng app lắng nghe **trong container**, trên `0.0.0.0` |
| `public` | bool | `false` | nginx chuyển request vào service này. Đúng **một** service có `public: true` |
| `health.path` | chuỗi bắt đầu bằng `/` | không | Đường dẫn kiểm tra sống. Có thì yêu cầu mã 2xx hoặc 3xx. Không có thì chỉ cần cổng trả về bất kỳ phản hồi HTTP nào |
| `health.timeout` | giây, 5–600 | `60` | Thời gian chờ service sẵn sàng khi deploy |
| `command` | mảng chuỗi | theo image | Ghi đè `CMD` |
| `env` | mảng tên nhóm | `[]` | Nhóm biến môi trường lưu trên panel ([isolation.md](./isolation.md)). Tên nhóm `^[a-z][a-z0-9-]{0,30}$` |
| `resources.memory` | chuỗi `256m`, `1g` | theo site | Giới hạn RAM. Tổng của các service không vượt mức của site |
| `resources.cpus` | số | theo site | Giới hạn CPU |
| `volumes` | map tên → đường dẫn trong container | không | Dữ liệu giữ qua các lần deploy. Lưu ở `data/sites/<slug>/volumes/<tên>` |
| `networks` | mảng | `[]` | Chỉ nhận `dpanel-api` (gọi API nội bộ của dpanel). Admin phải duyệt trên panel |

## 3. Các phần khác

### `static` (runtime `static`)

| Trường | Mặc định | Ý nghĩa |
|---|---|---|
| `build` | không | Lệnh build, ví dụ `npm ci && npm run build`. Chạy trong container `node:22-alpine` tạm, không có mạng nội bộ |
| `output` | `.` | Thư mục chứa file đã build, ví dụ `dist` |
| `spa` | `false` | `true` thì URL không khớp file sẽ trả `index.html` |

### `hooks`

| Trường | Chạy khi | Lỗi thì |
|---|---|---|
| `preSwitch` | Release mới đã khỏe, **trước** khi chuyển nginx (ví dụ migration) | Hủy deploy, giữ bản cũ |
| `postDeploy` | **Sau** khi chuyển nginx (ví dụ đồng bộ domain) | Ghi cảnh báo, không rollback |

Mỗi hook: `{ service: <name>, run: [mảng chuỗi], timeout: giây (mặc định 120, tối đa 900) }`. Chạy bằng `docker exec` trong container của release mới. Không chạy qua shell, trừ khi `run` tự gọi `sh -c`.

### Worker (giai đoạn 5)

Worker là một service **không** `public`, **không** cần `port`, chạy liên tục, ví dụ xử lý hàng đợi. Worker deploy cùng release với các service khác.

### `cron` (giai đoạn 5)

```yaml
cron:
  - name: expire-plans            # ^[a-z][a-z0-9-]{0,30}$, không trùng trong site
    schedule: "*/5 * * * *"       # cú pháp cron 5 trường, giờ UTC
    service: api                  # chạy trong container của service này (release đang active)
    run: ["/app/bin/worker", "expire-plans"]
    timeout: 300                  # giây, mặc định 300, tối đa 900
```

**Giới hạn:**
- Tối đa 10 job một site.
- Chu kỳ ngắn nhất 1 phút.
- Không chạy chồng: lần trước chưa xong thì bỏ lượt này và ghi log "skipped".

**Thực thi (quyết định D9): container `scheduler` riêng trong `compose.yml`.**
- Một tiến trình nhỏ đọc `data/panel/site-runtime/<slug>/cron.json`. File này được sinh từ plan mỗi lần deploy hoặc rollback; xóa site thì xóa file.
- Đến giờ thì chạy `docker exec dpsite-<slug>-<service>-<activeColor> <run...>` với timeout.
- Site đang suspend hoặc chờ xóa thì không chạy.
- Scheduler cần Docker socket để `docker exec`, giống `cache-collector`. Giới hạn RAM và CPU nhỏ (ví dụ 64 MB, 0.25 CPU).
- Lý do tách khỏi `cache-collector`: lỗi của cron không ảnh hưởng số liệu dashboard và ngược lại.

**Log:**
- Ghi vào `logs/sites/<slug>/cron-<name>.log`, mỗi lần chạy có thời điểm, mã thoát, thời lượng.
- Cắt file khi quá 1 MB, giữ một bản cũ.
- Panel có tab Cron trên trang site: danh sách job, lần chạy gần nhất, trạng thái, xem log.

**Health:** scheduler ghi heartbeat vào `data/panel/cache/scheduler-state.json`. `dpanel health` báo lỗi khi heartbeat cũ quá 2 phút.

## 4. Giới hạn bảo mật (bắt buộc)

Manifest đến từ repo người dùng nên là dữ liệu không tin cậy. Panel sinh compose **chỉ từ các trường trong đặc tả**, nên các thứ sau không thể xuất hiện trong compose:

- `privileged`, `cap_add`, `devices`, `security_opt`, `pid`, `ipc`, `network_mode`, `userns_mode`;
- `ports` (publish cổng ra host);
- bind mount thư mục host, `/var/run/docker.sock`.

Ngoài ra:

- **Đường dẫn trong repo:** `build.context` và `build.dockerfile` được chuẩn hóa rồi kiểm tra vẫn nằm trong `apps/<domain>/`. Không có `..` thoát ra ngoài, không có đường dẫn tuyệt đối, không đi qua symlink trỏ ra ngoài (dùng `realpath`, giống `resolveJailPath` trong `site-files.ts`).
- **Image:** `image` chỉ nhận dạng `registry/owner/name`, ký tự hợp lệ, không chứa tag. Tag do lần deploy truyền vào.
- **Volume:** chỉ là tên. Đường dẫn trên host do panel quyết định. Đích mount phải là đường dẫn tuyệt đối, không phải `/`, `/proc`, `/sys`, `/dev`. Tối đa 5 volume.
- **Kích thước:** `dpanel.yml` tối đa 64 KB. Số service, hook, cron có giới hạn như trên.
- **Build:** chạy lần lượt, mỗi lần một build trên toàn VPS (khóa chung), có timeout (mặc định 20 phút). Build lỗi không ảnh hưởng release đang chạy.
- **Network `dpanel-api`:** chỉ được nối khi admin đã bật "Allow internal API" cho site trên panel. Manifest tự khai báo thì chưa đủ.

## 5. Ví dụ

### `docker`: Go API một service

```yaml
version: 1
runtime: docker
services:
  app:
    build: { dockerfile: Dockerfile }
    port: 8080
    public: true
    health: { path: /healthz }
    env: [app]
```

### `docker`: Next.js

```yaml
version: 1
runtime: docker
services:
  web:
    build: { dockerfile: Dockerfile }   # Dockerfile dùng output: 'standalone'
    port: 3000
    public: true
    env: [web]
```

### `compose`: app.example.com (Go API và Nuxt web)

```yaml
version: 1
runtime: compose
services:
  api:
    build: { context: ., dockerfile: apps/api/Dockerfile }
    port: 3000
    public: true                  # Go là cổng vào duy nhất, tự chuyển trang Admin sang web
    health: { path: /healthz }
    env: [api]                    # WEB_UPSTREAM_URL=http://web:3001, DPANEL_API_BASE_URL=http://dpanel:3000, ...
    networks: [dpanel-api]
  web:
    build:
      context: .
      dockerfile: apps/web/Dockerfile
      args: { NUXT_API_INTERNAL_URL: "http://api:3000" }
    port: 3001
    env: [web]
hooks:
  postDeploy:
    - service: api
      run: ["/app/bin/sync-domains"]
```

Kiểm tra lại đường dẫn Dockerfile, `/healthz` và lệnh đồng bộ domain theo repo của app lúc triển khai.

### `image`: build trên GitHub Actions

```yaml
version: 1
runtime: image
services:
  app:
    image: ghcr.io/owner/app
    port: 8080
    public: true
    health: { path: /healthz }
    env: [app]
```

CI build và đẩy `ghcr.io/owner/app:<sha>`, rồi gọi API deploy với `{ "tag": "<sha>" }` ([deploy.md](./deploy.md), mục 5).

### `static`: Vite SPA

```yaml
version: 1
runtime: static
static:
  build: npm ci && npm run build
  output: dist
  spa: true
```

## 6. Tự nhận diện (giai đoạn 5)

Chỉ dùng khi repo **không có** `dpanel.yml`. Kết quả hiển thị trên form tạo site để người dùng xác nhận, không tự áp dụng.

| Thấy trong repo | Đề xuất |
|---|---|
| `Dockerfile` ở gốc | `docker`, cổng lấy từ `EXPOSE` đầu tiên (không có thì để trống, bắt nhập) |
| `package.json` có `nuxt` | `node` (preset Nuxt) |
| `package.json` có `next` | `docker`, kèm gợi ý Dockerfile mẫu cho Next.js trong Help |
| `composer.json` hoặc `index.php` hoặc `public/index.php` | `php` |
| Chỉ có `index.html` | `static` |
| Không khớp gì | Không đề xuất, mở trang Help "Choosing a runtime" |

## 7. Lỗi kiểm tra trả về

Panel trả danh sách lỗi theo dạng `{ path: "services.api.port", message: "Required when public is true" }`. Giao diện hiển thị đủ danh sách, kèm link sang trang Help `dpanel.yml` (mục tương ứng). Có lỗi thì không deploy.
