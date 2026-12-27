# Deploy, release và rollback

Áp dụng cho mọi runtime: `node`, `php`, `docker`, `compose`, `image`, `static` (từ giai đoạn 6 không còn Rebuild/Update).

## 1. Nguyên tắc

- Release đang chạy không bị đụng tới cho tới khi release mới đã khỏe.
- Lỗi ở bất kỳ bước nào thì giữ release cũ, ghi lỗi, báo trên panel.
- Một site chỉ có một thao tác tại một thời điểm. Panel kiểm tra trạng thái `data/panel/site-ops/<domain>.json` (`site_op_status_write`) và tiến trình đang chạy (`pgrep site-(deploy|rollback|git-sync)…`, cộng đánh dấu trong tiến trình panel cho bước 1–2). Yêu cầu đến khi đang bận được lưu thành **một** yêu cầu chờ (`pending.json`), chạy ngay sau thao tác hiện tại. `SiteOpStreamModal` và `GET /api/websites/:domain/operation` hiện tiến trình.
- Chạy `dpanel site-deploy` từ SSH không đi qua kiểm tra trên; đừng chạy song song với deploy từ panel.
- Build dùng thêm một khóa chung cho toàn VPS (mỗi lần một build) để tránh hết RAM.
- **Repo private dùng deploy key, không dùng GitHub token.** Panel không hỏi, không nhận, không lưu token GitHub.
  - Mỗi site có một SSH key ed25519 chỉ đọc do dpanel tạo (`ssh-keygen` trong container panel), lưu ở `settings.json` → `deployKey { publicKey, privateKey (mã hóa DPANEL_SECRETS_KEY), fingerprint, createdAt }`. API chỉ trả public key + fingerprint.
  - Form Create website: **Get deploy key** tạo key **trước khi có site** (`POST /api/websites/deploy-key-draft`), lưu nháp theo repo ở `data/panel/deploy-key-drafts.json` (private key mã hóa, tự bỏ sau 7 ngày). Detect runtime đọc repo private bằng key nháp này (`repo-probe.sh`: `ls-remote` + clone bare không checkout). Bấm Create thì key nháp chuyển sang `settings.json` của site; site thứ hai cùng repo nhận key khác.
  - Create website có repo mà chưa có key nháp thì tạo key mới; site cũ chưa có key thì tạo ở lần Deploy đầu tiên. Integrations → Deploy key: xem, copy, Regenerate (ghi sự kiện bảo mật `deploy_key_generated`).
  - Create: repo đọc được qua HTTPS ẩn danh, hoặc GitHub đã chấp nhận deploy key → deploy luôn. Ngược lại → trả `needsDeployKey` + public key; admin thêm key vào GitHub → Settings → Deploy keys (tắt write access) rồi bấm Deploy.
  - `site-git-sync.sh`: thử `git ls-remote` HTTPS không credential trước; lỗi thì `site-secrets.mjs deploy-key` giải mã key ra file tạm 0600 (xóa khi thoát), `GIT_SSH_COMMAND` với `IdentitiesOnly`, `StrictHostKeyChecking=yes` và host key GitHub ghim sẵn ở `infra/scripts/lib/github_known_hosts`. Cổng 22 bị chặn → `ssh.github.com:443`. Remote `origin` không bao giờ chứa credential.
  - GitHub không cho một deploy key dùng cho hai repo → mỗi site một key.
  - **Xóa site:** xóa mềm (24h) giữ key để Restore. Purge (`site-delete.sh --purge`) xóa `settings.json` (deploy key, webhook secret, registry token) và `site-env/<slug>/` **ngay**, không chờ bước chạy nền; log ghi fingerprint để admin gỡ key trên GitHub (panel không có quyền gỡ). `prune_orphan_site_artifacts` (nginx-reload, `dpanel health --fix`, cuối purge) gọi `dpanel_runtime.py prune-orphan-data`: xóa `site-runtime/<slug>*` và `site-env/<slug>/` không còn site trong `sites.json` (không làm gì nếu `sites.json` đọc lỗi). `createDeployKey` kiểm tra site còn tồn tại trước khi ghi. File key tạm (`dpanel-git.*`, `dpanel-key-*` trong /tmp) bị xóa khi chạy xong; bản sót lại do tiến trình bị kill được dọn ở lần chạy sau.

## 2. Các bước deploy

Màu mới (`<new>`) là màu khác `activeColor`. Lần đầu dùng `blue`.

| # | Bước | Ai làm | Lỗi thì |
|---|---|---|---|
| 1 | Lấy code: `git fetch` + `checkout --force --detach` commit của nhánh đã chọn (runtime `image` không có repo: bỏ qua). Site không có GitHub thì dùng file trong `apps/<domain>/` | Panel gọi `site-git-sync.sh` (repo public: HTTPS; private: deploy key của site, §1) | Dừng |
| 2 | Đọc `dpanel.yml`, kiểm tra, đọc `.env` của repo (mã hóa vào plan, [isolation.md](./isolation.md) §4.1), ghi `plans/<release>.json`, ghi release `building` | Panel (`panel/server/utils/runtime/`) | Dừng, trả danh sách lỗi |
| 3 | Build image từng service (`docker build -t dpsite/<slug>-<svc>:<release>`), hoặc pull image với tag yêu cầu | `site-deploy.sh` | Release `failed`, dừng |
| 4 | Ghi `compose.d/sites/<slug>.yml` (JSON) cho màu mới. Script tạo network `dpsite-<slug>-<new>` (compose khai báo `external`), nối nginx vào, ghi override biến môi trường tạm, rồi `docker compose -p dpsite-<slug> up -d --no-build --pull never` các service màu mới. Runtime `static`: chép `static.output` vào `apps/<domain>/.releases/<release>`, không có container | `site-deploy.sh` | Dừng container màu mới, release `failed` |
| 5 | Health check service công khai (và service có `health`) | `site-deploy.sh` | Như trên, kèm 60 dòng log cuối của container |
| 6 | Hook `preSwitch` | `site-deploy.sh` | Như trên |
| 7 | Ghi vhost trỏ sang màu mới, `nginx -t`, reload | Hàm vhost dùng chung | Ghi lại vhost cũ, reload, release `failed` |
| 8 | Release mới `active`, release cũ `previous`, ghi `activeColor` | `site-deploy.sh` | — |
| 9 | Chờ 10 giây cho request đang dở xong, rồi dừng container màu cũ (không xóa image) | `site-deploy.sh` | Ghi cảnh báo |
| 10 | Hook `postDeploy`, dọn release thừa (giữ 3 `previous`) | `site-deploy.sh` | Ghi cảnh báo |

**Health check** chạy từ container nginx, vì nginx đã ở trong network của màu mới:

```
docker exec <nginx> wget -q -O /dev/null --timeout=3 http://dpsite-<slug>-<svc>-<new>:<port><path>
```

Thử lại mỗi 2 giây cho tới `health.timeout`.
- Có `health.path`: chỉ chấp nhận mã 2xx hoặc 3xx.
- Không có `health.path`: chỉ cần nhận được bất kỳ phản hồi HTTP nào, như `_node_app_http_ready`. Lưu ý mã thoát 8 của wget vẫn tính là đang chạy.

Khai báo sai cổng sẽ bị bắt ở bước này. Thông báo lỗi phải gợi ý: "App must listen on 0.0.0.0:<port>".

**Runtime `static`:**
- Bước 3 build vào `apps/<domain>/.releases/<release>/`.
- Bỏ bước 4–6 và bước 9.
- Bước 7 đổi `root` của vhost sang release mới.
- Vhost chặn `/.git`, `/.env`, `/.releases` ngoài release đang dùng.

## 3. Rollback

- Panel hiện danh sách release (tối đa 3 `previous`), mỗi release có commit, thời điểm và nút **Rollback**.
- Rollback chạy bước 4–9 với image hoặc thư mục static của release đã chọn, **không build lại** và **không chạy lại** `preSwitch`.
- Plan của release đó dùng đúng bản đã lưu, không đọc lại `dpanel.yml`.
- Nhóm biến môi trường dùng giá trị hiện tại.

## 4. Kích hoạt deploy

| Nguồn | Cách | Kiểm tra |
|---|---|---|
| Panel | Nút **Deploy** trên trang site | Session đăng nhập |
| GitHub webhook | `POST /api/hooks/github/<hookId>` | `hookId` ngẫu nhiên theo site, chữ ký `X-Hub-Signature-256` (HMAC SHA-256 với secret của site, so sánh thời gian hằng), chỉ sự kiện `push` vào đúng nhánh |
| CI / máy khác | `POST /api/sites/<domain>/deploy` | API key quyền `deploy` gắn đúng site ([isolation.md](./isolation.md)) |

- Đang có deploy chạy mà có yêu cầu mới thì ghi **một** yêu cầu chờ. Deploy xong mới chạy yêu cầu chờ với commit mới nhất. Không xếp hàng vô hạn.
- Webhook trả `202` ngay, không chờ build xong.
- Webhook sai chữ ký thì trả `401` và áp giới hạn tần suất giống API key (khoảng 1 yêu cầu/giây/IP).

## 5. Runtime `image` và CI

Phù hợp VPS RAM nhỏ, không đủ để build trên máy:

1. GitHub Actions build và đẩy `ghcr.io/owner/app:<sha>`.
2. CI gọi `POST /api/sites/<domain>/deploy` với `{ "tag": "<sha>" }`.
3. dpanel pull rồi chạy từ bước 4.

Repo private:
- Token đọc registry lưu trên panel (mã hóa như secret).
- `docker login` dùng `--password-stdin`, với `DOCKER_CONFIG` riêng của site đặt trong `data/sites/<slug>/docker/`.
- Không ghi token vào `~/.docker` chung.

Tag chỉ nhận `^[A-Za-z0-9_][A-Za-z0-9_.-]{0,127}$`.

## 6. API mới

Session đăng nhập trừ khi ghi khác.

| Endpoint | Nhiệm vụ |
|---|---|
| `GET /api/websites/:domain/runtime` | Manifest đã chuẩn hóa, danh sách service, release đang chạy, các release `previous`, lỗi kiểm tra gần nhất |
| `POST /api/websites` | Tạo site. Body `{ domain, runtime, githubUrl?, branch?, deploy? }`. Có repo thì site nhận deploy key (key nháp của form nếu có). Repo public, repo private đã thêm key, hoặc PHP không repo thì deploy lần đầu luôn, trả `op: "deploy"`; repo chưa đọc được trả `op: null`, `needsDeployKey: true`, `deployKey { publicKey, fingerprint }`, `deployKeyAddUrl` |
| `POST /api/websites/detect` | Gợi ý runtime từ repo GitHub. Body `{ githubUrl, branch? }`. Repo private đọc bằng deploy key nháp; chưa có key hoặc GitHub từ chối → `access: "denied"` |
| `POST /api/websites/deploy-key-draft` | Deploy key cho form Create, trước khi có site. Body `{ githubUrl }`. Trả `deployKey { publicKey, fingerprint, createdAt }`, `addUrl` |
| `POST /api/websites/:domain/deploy` | Bắt đầu deploy. Body `{ ref?, tag?, githubUrl?, branch? }`. Trả `202`, `{ queued }` |
| `POST /api/websites/:domain/deploy-key` | Tạo mới / thay deploy key của site. Trả `deployKey { publicKey, fingerprint, createdAt }`, `addUrl` (không bao giờ trả private key) |
| `POST /api/websites/:domain/rollback` | Body `{ releaseId }`. Trả `op: "rollback"` |
| `POST /api/websites/:domain/apply` | Tạo lại release đang chạy với nhóm biến và giới hạn hiện tại (không build) |
| `GET /api/websites/:domain/env-groups` | Tên nhóm và tên biến (không có giá trị) |
| `PUT /api/websites/:domain/env-groups/:group` | Body `{ set?, text?, remove?, apply? }`: thêm / thay / xóa biến, biến khác giữ nguyên. Giới hạn 64 KB, tên biến `^[A-Z_][A-Z0-9_]*$` |
| `DELETE /api/websites/:domain/env-groups/:group` | Xóa nhóm |
| `POST /api/websites/:domain/env-groups/:group/reveal` | Trả giá trị một biến, ghi sự kiện bảo mật (ai xem, lúc nào) |
| `POST /api/websites/:domain/webhook` | Tạo hoặc đổi `hookId` và secret webhook. Secret chỉ hiện một lần. `DELETE` tắt webhook |
| `POST /api/websites/:domain/site-key` | Tạo API key gắn site, trả key, secret (một lần) và các dòng env |
| `PUT /api/websites/:domain/settings` | `{ allowInternalApi?, databaseAccess? }`, chạy `site-network-ensure.sh` |
| `PUT /api/websites/:domain/registry` | `{ server, username, token }` đăng nhập registry riêng (token mã hóa). `DELETE` quên |
| `POST /api/hooks/github/:hookId` | Webhook GitHub (không session, kiểm tra chữ ký) |
| `POST /api/sites/:domain/deploy` | Deploy từ CI (API key quyền `deploy` gắn site) |

Mọi endpoint ghi gọi `assertSiteActive`. Endpoint theo khả năng dùng `assertSiteHasHttpService` (routing, mọi runtime) hoặc `assertSiteHasContainers` (resources, log container; mọi runtime trừ `static`). `assertNodeSite` đã bỏ.

Mỗi API mới phải ghi vào `README.md` gốc (mục API Keys) hoặc `docs/api-keys.md` nếu dùng API key.

## 7. Script mới

| Script | Nhiệm vụ |
|---|---|
| `infra/scripts/site-deploy.sh <domain> <release>` | Bước 1, 3–10, đọc `plans/<release>.json` |
| `infra/scripts/site-rollback.sh <domain> <release>` | Rollback |
| `infra/scripts/site-network-ensure.sh [domain]` | Nối nginx (và `dpanel` vào `dpanel-api`) vào network của site đang chạy |
| `infra/scripts/site-runtime-stop.sh <domain>` | Dừng mọi container của site (dùng cho suspend, delete) |

`site-suspend.sh`, `site-unsuspend.sh`, `site-delete.sh`, `site-restore.sh`, `site-purge-expired.sh` phải xử lý thêm runtime mới:
- dừng hoặc chạy lại project `dpsite-<slug>`;
- purge thì xóa image, network, `compose.d/sites/<slug>.yml`, `data/panel/site-runtime/<slug>*`, `data/panel/site-env/<slug>/`, `data/sites/<slug>/`.

**Deploy lại từ SSH** khi panel không vào được:
- `site-deploy.sh <domain> <release>` chạy lại với plan đã có;
- đổi manifest thì phải deploy từ panel, vì việc kiểm tra manifest chỉ nằm trong panel.
