# Runtime đa dự án và menu Help

Bộ tài liệu thiết kế để dpanel chạy được nhiều loại dự án: Go, Python, Rust, monorepo nhiều service, image dựng sẵn, trang tĩnh. Trước bộ tài liệu này dpanel chỉ chạy được Node (Nuxt/Nitro) và PHP; nay có sáu runtime: `node`, `php`, `docker`, `compose`, `image`, `static`. Bộ tài liệu cũng thiết kế menu **Help** trên panel, hướng dẫn ngắn gọn cách chọn và cấu hình từng runtime.

Trạng thái: **Đã triển khai giai đoạn 0–6, chưa kiểm tra** (chưa chạy test/build, chưa thử trên VPS). Agent sửa phần này đọc hết thư mục trước khi sửa code.

## Mục lục

| File | Nội dung |
|---|---|
| [architecture.md](./architecture.md) | Hai lớp Site và Runtime, mô hình dữ liệu, cách đặt tên container, network, file sinh ra |
| [manifest.md](./manifest.md) | Đặc tả `dpanel.yml`: các trường, kiểm tra hợp lệ, giới hạn bảo mật, ví dụ cho từng runtime, tự nhận diện |
| [deploy.md](./deploy.md) | Quy trình deploy không gián đoạn, release, rollback, webhook, CI, các API mới |
| [isolation.md](./isolation.md) | Cách ly giữa các site: network, API key theo site, nhóm biến môi trường và mã hóa secret |
| [help-menu.md](./help-menu.md) | Menu Help: vị trí, route, cấu trúc dữ liệu, nội dung từng trang |
| [implementation-plan.md](./implementation-plan.md) | Quyết định đã chốt, kế hoạch triển khai liền 7 giai đoạn, rà soát cuối, báo cáo |
| [decision-log.md](./decision-log.md) | Câu hỏi chờ người dùng trả lời và các câu đã trả lời trong lúc triển khai |

## Mục tiêu

1. Mọi dự án có `Dockerfile` chạy được trên dpanel mà không cần sửa dpanel.
2. Dự án nhiều service (ví dụ app.example.com: Go API và Nuxt web) chạy được dưới một site.
3. Deploy không làm site gián đoạn. Bản build lỗi không làm chết bản đang chạy. Có nút rollback.
4. Site này không đọc được, không gọi được, không sửa được site khác.
5. Site Node và PHP cũ không bị ảnh hưởng ở giai đoạn 0–5. Giai đoạn 6 làm lại Node và PHP theo mô hình mới và xóa code cũ. Người dùng xóa site cũ rồi deploy lại, không có migrate.
6. Người dùng biết nên chọn runtime nào và cấu hình ra sao nhờ menu Help, không phải đọc code.

## Quy tắc cho agent triển khai

Các quy tắc chung của repo nằm ở [`agents.md`](../../agents.md). Các quy tắc riêng cho phần này:

- **Làm liền giai đoạn 0 → 6** theo [implementation-plan.md](./implementation-plan.md), không dừng giữa chừng. Các câu hỏi đã biết được chốt ở mục 1 của file đó, bảng quyết định đó thắng mọi chỗ khác.
- **Không commit, không chạy build/test/lint.** Xem quyết định D2, D3.
- **Gặp chỗ chưa rõ** (D4):
  - không tự quyết;
  - ghi câu hỏi vào [decision-log.md](./decision-log.md), gác phần đó lại;
  - làm tiếp phần rõ ràng;
  - cuối cùng hỏi tất cả câu hỏi một lần, làm nốt, rà soát rồi báo cáo.
- **Mỗi giai đoạn cập nhật tài liệu trong cùng thay đổi:**
  - đổi trạng thái giai đoạn trong bảng dưới;
  - viết lại phần tài liệu đã lệch so với code đã làm;
  - thêm hoặc cập nhật trang Help của runtime vừa xong (xem [help-menu.md](./help-menu.md), mục "Quy tắc cập nhật").
- **Không phá site đang chạy ở giai đoạn 0–5.**
  - Site `node` và `php` cũ giữ nguyên script, compose fragment và vhost.
  - Mọi thay đổi `sites.json` phải đọc được dữ liệu cũ.
- **Manifest là dữ liệu không tin cậy.**
  - `dpanel.yml` nằm trong repo của người dùng.
  - Panel tự sinh compose từ manifest đã kiểm tra hợp lệ, không bao giờ chạy `docker-compose.yml` của người dùng (xem [manifest.md](./manifest.md), mục "Giới hạn bảo mật").
- **Giao diện panel dùng class dùng chung** trong `panel/assets/css/main.css` và skeleton theo từng section, như quy định trong `agents.md`.
- **Ngôn ngữ giao diện:**
  - Help song ngữ `en` và `vi` qua `@nuxtjs/i18n`, mặc định `en`.
  - Các trang khác tạm giữ tiếng Anh. Sau này mới chuyển sang i18n.
- **Không in secret** (API secret, token GitHub, giá trị biến môi trường) ra log, ra kết quả API hay ra báo cáo.

## Trạng thái các giai đoạn

| Giai đoạn | Nội dung | Trạng thái |
|---|---|---|
| 0 | Menu Help song ngữ cho hai runtime hiện có (`node`, `php`) | Xong (chưa kiểm tra) |
| 1 | Runtime `docker` một service, `dpanel.yml`, deploy build → health check → chuyển nginx | Xong (chưa kiểm tra) |
| 2 | Runtime `compose` nhiều service, nhóm biến môi trường, hook | Xong (chưa kiểm tra) |
| 3 | Cách ly: network theo site, network `dpanel-api`, API key bắt buộc gắn site, mã hóa secret | Xong (chưa kiểm tra) |
| 4 | Runtime `image` (build trên CI), webhook GitHub, rollback | Xong (chưa kiểm tra) |
| 5 | Runtime `static`, tự nhận diện, worker, cron (container scheduler) | Xong (chưa kiểm tra) |
| 6 | Làm lại `node`, `php` theo mô hình mới (PHP mỗi site một php-fpm), xóa code cũ | Xong (chưa kiểm tra) |
| Hỏi | Hỏi các câu hỏi đã gom, làm nốt phần đã gác | Chưa làm |
| Rà soát | Rà soát toàn bộ, báo cáo | Chưa làm |

Trạng thái sau khi agent làm xong: "Xong (chưa kiểm tra)". Người dùng chạy kiểm tra và thử trên VPS rồi đổi thành "Xong".

## Quyết định đã chốt

- Tài liệu thiết kế viết bằng tiếng Việt, đặt trong `docs/runtimes/`.
- Có menu **Help** trên sidebar panel, hướng dẫn runtime cho từng loại và cách cấu hình. Ngắn gọn, dễ hiểu.
- Cấu hình build và chạy nằm trong repo dự án (`dpanel.yml`). Giá trị secret nằm trên panel, không nằm trong git.
- Các quyết định triển khai (D1–D10) nằm ở [implementation-plan.md](./implementation-plan.md), mục 1.

## Vấn đề đã phát hiện trong code hiện tại

Các vấn đề dưới đây được ghi nhận khi thiết kế. Đã xử lý ở giai đoạn ghi bên phải (chưa kiểm tra trên VPS).

| Vấn đề | Chỗ | Xử lý ở |
|---|---|---|
| Form tạo site ghi "Node (Nuxt, Next..)", nhưng container chỉ chạy `.output/server/index.mjs` (Nuxt/Nitro). Next.js không chạy được. | `panel/pages/websites/create.vue`, `infra/docker/node/runtime/entrypoint.sh` | Giai đoạn 0 sửa nhãn thành "Node (Nuxt / Nitro)". Next.js dùng runtime `docker` sau giai đoạn 1. |
| Mọi API key quyền `read_write` sửa được routing của **mọi** site, vì `siteDomain` lấy từ body. | `panel/server/api/internal/routing-*.post.ts` | Giai đoạn 3 (bỏ key toàn cục, key bắt buộc gắn site) |
| Mọi container cùng network `stack`, nên site gọi được MariaDB, Redis, container site khác và API của panel. | `compose.yml`, `write_node_compose_fragment` | Giai đoạn 3 |
| Rebuild site Node build ngay trong container đang chạy. Trong lúc build site trả 502, build lỗi thì site không lên lại. | `node_container_build` trong `infra/scripts/_helpers.sh` | Giai đoạn 6 (node làm lại theo quy trình deploy mới, xóa code cũ) |
| `.env` của site nằm trong `apps/<domain>/`, tức là cùng thư mục code. | `panel/server/utils/site-env.ts` | Runtime mới dùng nhóm biến lưu ngoài thư mục code (giai đoạn 2 và 3). Giai đoạn 6 bỏ cách cũ |
| php-fpm dùng chung cho mọi site PHP, nên site PHP đọc được file của site khác. | `compose.yml` service `php-fpm` | Giai đoạn 6 (mỗi site một php-fpm) |
