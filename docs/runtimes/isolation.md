# Cách ly giữa các site

Cần có trước khi cho nhiều người hoặc nhiều dự án không tin nhau dùng chung VPS (giai đoạn 3).

## 1. Hiện trạng trước giai đoạn 3 (đã xử lý, chưa kiểm tra trên VPS)

| Rủi ro | Nguyên nhân |
|---|---|
| Site A gọi được container của site B, MariaDB, Redis, phpMyAdmin, API của panel | Mọi container cùng network `stack` |
| Một API key `read_write` sửa được routing của mọi site | `routing-domains`, `routing-reconcile` lấy `siteDomain` từ body, key không gắn với site |
| Secret nằm trong thư mục code | `apps/<domain>/.env` |

## 2. Network

| Network | Thành viên | Mục đích |
|---|---|---|
| `stack` (giữ nguyên) | nginx, dpanel, mariadb, phpmyadmin, redis, cache-collector, scheduler | Hạ tầng chung. Không có container site nào (php-fpm dùng chung và site `node` cũ đã bỏ ở giai đoạn 6) |
| `dpsite-<slug>-<color>` | Các service của một release, nginx | Service trong site gọi nhau, nginx chuyển request vào |
| `dpanel-api` | dpanel, service đã được duyệt | Gọi `http://dpanel:3000/api/internal/...` |
| `dpsite-<slug>-db` (tùy chọn) | mariadb (alias `mariadb`), các service của site | Site dùng MariaDB mà không vào `stack` |

- Service runtime mới **không** vào `stack`.
- Cần MariaDB thì admin bật "Database access" cho site. Panel tạo `dpsite-<slug>-db` và nối `mariadb` vào. Quyền trong MariaDB vẫn theo user và database gắn với site (`databases.json`). Network chỉ thêm một lớp chặn.
- Redis dùng chung **không** mở cho site runtime mới. Site cần Redis thì khai báo một service Redis riêng trong manifest, có volume.
- Nối mạng bằng `docker network connect` trong `site-network-ensure.sh`. Script chạy được nhiều lần mà kết quả không đổi.

## 3. API key theo site

Mở rộng `ApiKeyRecord` trong `panel/server/utils/api-keys.ts`:

```ts
type ApiKeyPermission = 'read' | 'read_write' | 'deploy'
type ApiKeyRecord = {
  // các trường hiện có
  siteDomain: string           // bắt buộc; không còn key toàn cục (quyết định D8)
}
```

- **Không còn key toàn cục.**
  - Khi cập nhật, `update.sh` xóa mọi key không có `siteDomain` khỏi `api-keys.json`, và ghi số key đã xóa vào log cập nhật (không ghi giá trị key).
  - Code đọc key cũng bỏ qua key không có `siteDomain`, phòng trường hợp file được sửa tay.
- **Kiểm tra theo site:**
  - Endpoint nội bộ chỉ chấp nhận khi `body.siteDomain` (hoặc `:domain` trên URL) bằng đúng `siteDomain` của key.
  - Sai thì trả `403`. Không trả `404`, để không lộ site nào có trên VPS.
- **Ngoại lệ `GET /api/sites/check`:** key quyền `read` của bất kỳ site nào cũng hỏi được mọi domain. Lý do: app cần biết domain khách nhập đã bị site khác dùng chưa. Kết quả chỉ có `available`.
- **Quyền `deploy`:** chỉ dùng được với `POST /api/sites/:domain/deploy` của đúng site.
- **Giao diện:**
  - Trang **Settings → API Keys**: thêm cột Site. Ô chọn site là bắt buộc khi tạo key.
  - Trên trang site có nút "Create site key". Nút này tạo key gắn site và hiện đoạn env để dán vào nhóm biến.
- **Xóa site** (purge) thì xóa các key gắn với site đó.
- **Tài liệu:** cập nhật `docs/api-keys.md` và mục API Keys trong `README.md`. Ghi rõ các app đang dùng key cũ (ví dụ Winior Platform) phải tạo key mới sau khi cập nhật.

## 4. Nhóm biến môi trường và secret

- **Nhóm:**
  - Mỗi site có các nhóm do manifest khai báo (`env: [api]`), ví dụ `api`, `web`.
  - Nhóm chưa tồn tại thì panel tạo rỗng và báo trên trang site.
- **Lưu:** `data/panel/site-env/<slug>/<group>.env.enc` (thư mục `0700`, file `0600`, chủ sở hữu root). Nội dung là JSON `{ NAME: value }` đã mã hóa.
- **Mã hóa:**
  - AES-256-GCM, file `<group>.env.enc`, mỗi lần ghi một nonce mới.
  - Khóa `DPANEL_SECRETS_KEY` (32 byte, base64) đặt trong `/opt/stack/.env`.
  - Cài mới thì `install.sh` sinh khóa. Máy cũ thì `dpanel update` sinh khóa nếu chưa có, rồi `site-secrets.mjs migrate` chuyển các file `.env` của nhóm (nếu còn) sang `.enc`.
  - Cùng định dạng ở `panel/server/utils/runtime/secrets.ts` và `infra/scripts/lib/site-secrets.mjs`.
  - Mất khóa là mất secret: ghi rõ trong `CREDENTIALS.txt` và Help.
- **Đưa vào container:**
  - Ngay trước `docker compose up`, `site-secrets.mjs compose-env` giải mã các nhóm của từng service và ghi **một file compose override** `data/panel/site-env/<slug>/.run/<release>-<color>.json` (quyền `0600`). File chỉ có khối `environment` của từng service; biến preset (ví dụ `PORT`) thắng biến trùng tên trong nhóm; `$` được viết thành `$$` để compose không nội suy.
  - Không dùng `env_file`: override JSON giữ đúng giá trị nhiều dòng và ký tự đặc biệt, và compose không đọc file của người dùng.
  - `up` xong thì xóa file (kể cả khi `up` lỗi). Container đã chạy giữ biến. Docker tự restart container không cần lại file.
- **Hiển thị:**
  - Panel chỉ hiện tên biến.
  - Bấm xem giá trị thì gọi endpoint `reveal` và ghi vào sự kiện bảo mật (`panel/server/utils/security-events.ts`).
  - Không bao giờ ghi giá trị vào log deploy.
- **Build arg:** không nhận giá trị từ nhóm biến, vì giá trị sẽ nằm trong lớp của image. Ghi rõ trong Help.

## 5. Giới hạn tài nguyên

- `site-resources/<slug>.json` hiện có là mức trần của **cả site**.
- `resources` của từng service trong manifest phải nằm trong mức trần đó. Không khai báo thì panel chia đều phần còn lại cho các service.
- Container chạy với `read_only: false`, `restart: unless-stopped` và `init: true`. Không có các quyền ở [manifest.md](./manifest.md), mục 4.
