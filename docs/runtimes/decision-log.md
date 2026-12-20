# Nhật ký câu hỏi khi triển khai

Theo quyết định D4 trong [implementation-plan.md](./implementation-plan.md). Gặp chỗ chưa rõ thì agent không tự quyết và không dừng:
1. ghi câu hỏi vào "Câu hỏi chờ";
2. gác phần việc phụ thuộc vào câu hỏi đó;
3. làm tiếp phần rõ ràng.

Hết việc rõ ràng thì hỏi người dùng tất cả câu hỏi một lần, ghi câu trả lời, rồi chuyển câu hỏi xuống "Đã trả lời".

**Thế nào là chỗ chưa rõ:**
- tài liệu lệch với code;
- phải chọn giữa hai cách hợp lý mà lựa chọn ảnh hưởng hành vi, bảo mật, dữ liệu, giao diện hoặc hợp đồng API;
- thiếu thông tin.

Việc nhỏ hiển nhiên (đặt tên, chia file) không ghi ở đây.

## Mẫu

```
### Q<số>: <giai đoạn>, <tiêu đề ngắn>
- Tình huống: ...
- Các hướng: (a) ... (b) ...
- Đề xuất: ... vì ...
- Phần việc bị gác: file, chức năng, giai đoạn sau phụ thuộc (nếu có)
- Trả lời: (điền sau khi hỏi) ...
- Đã làm theo: (điền sau khi làm nốt) ...
```

## Câu hỏi chờ

### Q1: giai đoạn 6, giữ `infra/docker/node`
- Tình huống: kế hoạch giai đoạn 6 xóa code Node cũ. Nhưng `infra/docker/node` (Dockerfile, `runtime/entrypoint.sh`, `runtime/node-env-bridge.sh`) cũng là image của **panel** (`compose.yml` service `dpanel` build từ đó, nạp `.env` qua bridge).
- Các hướng: (a) giữ nguyên thư mục, chỉ bỏ phần dành cho site; (b) chuyển sang `infra/docker/panel` và sửa `compose.yml`, `install.sh`, `update.sh`.
- Đề xuất: (a), vì đổi đường dẫn image panel làm `dpanel update` trên VPS cũ phức tạp hơn mà không lợi gì.
- Phần việc bị gác: không (đã làm theo đề xuất, chờ xác nhận).
- Trả lời:
- Đã làm theo:

### Q2: giai đoạn 6, lần cập nhật đầu tiên chạy `update.sh` cũ
- Tình huống: `dpanel update` chạy bản `update.sh` đang có trên VPS ở pha 1 (rsync code mới), rồi mới re-exec bản mới. Bản cũ không biết kiểm tra site cũ hay xóa file thừa.
- Các hướng: (a) bản mới kiểm tra site cũ ở cả hai pha, pha 2 xóa file thừa (script cũ, `infra/docker/php`), tài liệu yêu cầu xóa site cũ trước khi cập nhật; (b) phát hành một bản trung gian chỉ cập nhật `update.sh`.
- Đề xuất: (a), đơn giản và đủ an toàn vì site cũ được phát hiện trước khi đụng tới container.
- Phần việc bị gác: không (đã làm (a)).
- Trả lời:
- Đã làm theo:

### Q3: giai đoạn 4, `dpanel.yml` của runtime `image` lấy ở đâu
- Tình huống: runtime `image` không build từ repo, nhưng vẫn cần manifest (service, cổng, health, env).
- Các hướng: (a) có `githubUrl` thì lấy `dpanel.yml` trong repo (chỉ sync file, không build); không có thì đọc `apps/<domain>/dpanel.yml` (upload bằng File manager); (b) bắt buộc có repo.
- Đề xuất: (a), để CI không bắt buộc phải cho VPS đọc repo.
- Phần việc bị gác: không (đã làm (a)).
- Trả lời:
- Đã làm theo:

### Q4: giai đoạn 3, ma trận quyền API key
- Tình huống: tài liệu có ba quyền `read`, `read_write`, `deploy` nhưng không nói `deploy` có bao gồm `read` hay không.
- Các hướng: (a) `read_write` ⊇ `read`; `deploy` tách riêng, chỉ mở `POST /api/sites/:domain/deploy`; (b) `deploy` ⊇ `read_write`.
- Đề xuất: (a), vì key deploy nằm trong secret của CI, nên quyền càng hẹp càng tốt.
- Phần việc bị gác: không (đã làm (a)).
- Trả lời:
- Đã làm theo:

### Q5: rà soát, tên class `badge-node`
- Tình huống: rà soát cuối (implementation-plan §5) grep `badge-node` như dấu vết code cũ. Nhưng `badge-node` giờ là class badge của runtime `node` trong `utils/runtimes.ts` và `main.css` (cùng họ với `badge-docker`, `badge-static`…).
- Các hướng: (a) giữ tên; (b) đổi thành `badge-rt-node`… cho mọi runtime.
- Đề xuất: (a), tên đúng nghĩa và không phải code cũ.
- Phần việc bị gác: không.
- Trả lời:
- Đã làm theo:

### Q6: giai đoạn 6, file upload của site Node
- Tình huống: preset Node chạy user `node` (không phải root) và không có volume. File app ghi vào `public/` hay thư mục khác trong container mất sau mỗi deploy (container mới từ image mới). Trước đây site Node chạy thẳng trong `apps/<domain>/` nên file còn lại.
- Các hướng: (a) giữ như hiện tại, Help ghi rõ: cần lưu file thì dùng runtime `docker`/`compose` với `volumes`; (b) preset Node tự thêm một volume cố định (ví dụ `/app/storage`) cho mọi site Node; (c) cho phép khai báo volume trong cài đặt site Node trên panel.
- Đề xuất: (a) trước, (b) nếu có app Node đang lưu upload trên đĩa.
- Phần việc bị gác: không (đã làm (a)).
- Trả lời:
- Đã làm theo:

## Đã trả lời

### Q9: đổi runtime của một site
- Tình huống: cần nút đổi runtime ở trang site → Deploy. Runtime nằm ở 3 chỗ (`sites.json`, `site-runtime/<slug>.json`, plan của release); chỉ đổi `sites.json` rồi Deploy thì vhost bị ghi sai kiểu (`site_write_vhost` đọc `state.runtime` cũ), container runtime cũ không bị dừng (sang PHP / static), và rollback lẫn runtime.
- Các hướng: (A) xóa runtime cũ rồi deploy runtime mới; (B) deploy runtime mới song song, ổn rồi mới xóa cũ; (C) clone sang site mới rồi đổi domain.
- Trả lời: (A), có kiểm tra cấu hình trước khi xóa, và xóa code trên server rồi tải lại từ GitHub.
- Đã làm theo: `POST /api/websites/:domain/runtime-switch` (`requestRuntimeSwitch` trong `server/utils/runtime/deploy.ts`). Thứ tự: `site-git-sync.sh` tải code vào `data/panel/site-runtime/<slug>/switch-src` → kiểm tra preset / `dpanel.yml` / `public/` (PHP) / `.env` trên bản đó (lỗi thì không đụng gì) → `site-runtime-switch.sh` xóa container, image, network màu, compose file, plan, cron; thay `apps/<domain>/` bằng bản mới; ghi runtime vào `sites.json` + state rỗng (giữ `nameSlug`) → deploy bình thường cùng commit, cùng log. Cần site có GitHub. Không rollback về runtime cũ. Giữ: env group, settings (deploy key, webhook, registry, database access), API key, DB, routing, resources, `data/sites/<slug>/`.

### Q8: nạp `.env` của repo
- Tình huống: site Nuxt (wealth.winior.com) commit `.env` vào repo private và chạy đúng ở local, nhưng trên dpanel thiếu toàn bộ biến (`database_not_configured`, `google_not_configured`), vì preset Node chỉ lấy env group `app`, không đọc `apps/<domain>/.env`.
- Các hướng: (a) giữ nguyên, người dùng dán `.env` vào env group; (b) bật nạp `.env` theo từng site trong `dpanel.yml`; (c) luôn nạp `.env` của repo cho mọi site.
- Trả lời: (c). dpanel phải chạy được mọi dự án như ở local, không bắt dự án sửa riêng cho dpanel.
- Đã làm theo: isolation.md §4.1. Env group vẫn thắng `.env` để ghi đè / giữ secret ngoài git.

### Q7: truy cập repo GitHub private
- Tình huống: token GitHub chỉ dùng cho một lần deploy (không lưu), nên webhook / CI deploy repo private bị lỗi; lưu token trong trình duyệt cũng không an toàn.
- Các hướng: (1) lưu token mã hóa trên server; (2) deploy key SSH chỉ đọc cho mỗi site, bỏ hẳn ô nhập token; (3) GitHub App.
- Trả lời: (2), và bỏ việc nhập token.
- Đã làm theo: deploy.md §1. Token cũ trong localStorage được plugin `legacy-github-token.client.ts` xóa.
