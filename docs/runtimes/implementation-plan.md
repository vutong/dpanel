# Kế hoạch triển khai

Các câu hỏi đã biết trước đều đã được người dùng trả lời (mục 1). Agent làm theo thứ tự sau:

1. Làm **liền** mọi việc rõ ràng của giai đoạn 0 → 6, không dừng giữa chừng.
2. Chỗ chưa rõ thì gác lại và ghi câu hỏi (D4).
3. Hỏi tất cả câu hỏi một lần ở cuối, rồi làm nốt phần đã gác (mục 4).
4. Rà soát toàn bộ (mục 5).
5. Báo cáo (mục 6).

**Câu giao việc cho agent ở cửa sổ khác:**

> Đọc `agents.md` và toàn bộ `docs/runtimes/`. Triển khai giai đoạn 0 đến 6 theo `docs/runtimes/implementation-plan.md`: làm hết việc rõ ràng trước, gom câu hỏi để hỏi một lần ở cuối, làm nốt, rồi rà soát và báo cáo theo mục 4–6.

## 1. Quyết định đã chốt

| # | Chủ đề | Quyết định |
|---|---|---|
| D1 | Ngôn ngữ Help | Song ngữ tiếng Anh và tiếng Việt bằng `@nuxtjs/i18n`, mặc định `en`. Hiện chỉ dịch phần Help (và các nhãn sidebar của nhóm Help, nút đổi ngôn ngữ). Sau này mở rộng cho cả panel. Chi tiết ở [help-menu.md](./help-menu.md), mục 3 |
| D2 | Git | **Không commit.** Để toàn bộ thay đổi trong working tree cho người dùng tự xem và commit |
| D3 | Kiểm tra | **Không chạy** build, test, lint, typecheck, `bash -n`, `shellcheck`. Tự kiểm tra bằng cách đọc lại code. Được chạy `npm install <gói>` trong `panel/` **chỉ để thêm dependency** (cập nhật `package-lock.json`), vì `install.sh` và `update.sh` build bằng lockfile. Không chạy gì trên VPS thật |
| D4 | Tình huống ngoài dự kiến | **Làm việc rõ ràng trước, gom phần chưa rõ để hỏi ở cuối.** Gặp chỗ chưa rõ (tài liệu lệch code, phải chọn giữa hai cách hợp lý, thiếu thông tin) thì không tự quyết và không dừng. Agent ghi câu hỏi vào [decision-log.md](./decision-log.md), mục "Câu hỏi chờ", gác phần đó lại và làm tiếp mọi phần không phụ thuộc vào nó. Hết việc rõ ràng thì hỏi người dùng tất cả câu hỏi một lần, rồi làm nốt. Xem mục 2 |
| D5 | Unit test | Thêm `vitest` vào `panel/` (script `npm test`). Viết test cho bộ kiểm tra `dpanel.yml` (mỗi giới hạn bảo mật một test) và các hàm thuần khác (chữ ký webhook, mã hóa secret, đặt tên). Không chạy, người dùng tự chạy |
| D6 | Site Node, PHP cũ | **Không migrate.** Người dùng sẽ xóa site cũ rồi deploy lại. Giai đoạn 6 làm lại `node`, `php` theo mô hình mới và **xóa hẳn** code cũ |
| D7 | PHP mới | Mỗi site một container php-fpm riêng (bỏ php-fpm dùng chung) |
| D8 | API key | **Bỏ key toàn cục.** Mọi key phải gắn một site. Key cũ không có site bị xóa khi cập nhật. Muốn dùng thì tạo key mới theo site |
| D9 | Cron | Container **scheduler riêng** trong stack. Worker là service không `public` trong manifest |
| D10 | Mặc định kỹ thuật | Đọc YAML bằng thư viện `yaml`. Build tối đa 20 phút. Mỗi lúc chỉ một build trên VPS. Giữ 3 release để rollback. Tự dọn image cũ sau deploy. Service không khai báo resources thì chia đều phần còn lại. Site mới không dùng Redis chung. MariaDB chỉ mở khi admin bật "Database access" |

Khi một tài liệu khác trong thư mục này còn ghi "cần chốt" hoặc mâu thuẫn với bảng trên, **bảng trên thắng**. Agent sửa lại tài liệu đó cho khớp.

## 2. Quy tắc khi triển khai

- **Đọc trước khi làm:** toàn bộ `docs/runtimes/`, `agents.md`, và code liên quan của từng giai đoạn.
- **Thứ tự:** làm đúng thứ tự giai đoạn. Giai đoạn sau được dựa vào code của giai đoạn trước.
- **Tài liệu đi cùng code.** Sau mỗi giai đoạn:
  - đổi trạng thái trong bảng ở [README.md](./README.md) thành "Xong (chưa kiểm tra)";
  - sửa phần tài liệu đã lệch với code vừa viết;
  - viết nội dung Help (cả `en` và `vi`) cho runtime vừa xong.
- **Site đang chạy:** giai đoạn 0–5 không đổi hành vi của site `node`, `php` cũ. Giai đoạn 6 xóa code cũ theo mục 3.
- **TypeScript:** type đầy đủ, không `any`, không `@ts-ignore`.
- **Shell:** `set -euo pipefail`, quote biến, dùng hàm có sẵn trong `_helpers.sh` trước khi viết mới.
- **Secret:** không in secret (API secret, token, giá trị biến môi trường) ra log, kết quả API hay báo cáo.
- **Chỗ chưa rõ (D4):**
  1. Ghi một mục vào `decision-log.md`, phần "Câu hỏi chờ", theo mẫu trong file: tình huống, các hướng, đề xuất, phần việc bị gác lại.
  2. Gác đúng phần phụ thuộc vào câu hỏi đó. Code của phần bị gác không viết dở. Nếu cần chỗ nối, ghi rõ trong decision-log chỗ đó nằm ở đâu.
  3. Làm tiếp mọi phần không phụ thuộc, kể cả các giai đoạn sau.
  4. Giai đoạn sau phụ thuộc vào phần bị gác thì làm phần độc lập của giai đoạn đó, phần phụ thuộc cũng gác lại và ghi vào cùng câu hỏi.
- **Việc nhỏ hiển nhiên** (đặt tên biến, chia file, thứ tự import) không cần hỏi. Chỉ hỏi khi lựa chọn ảnh hưởng hành vi, bảo mật, dữ liệu, giao diện hoặc hợp đồng API.

## 3. Các giai đoạn

### Giai đoạn 0: Menu Help song ngữ cho runtime hiện có

1. Thêm `@nuxtjs/i18n`, chọn phiên bản tương thích với phiên bản Nuxt trong `panel/package.json`. Cấu hình như [help-menu.md](./help-menu.md), mục 3.
2. Thêm nút đổi ngôn ngữ ở `sidebar-head`, cạnh `ThemeToggle`.
3. Tạo `panel/utils/runtimes.ts` làm **nguồn duy nhất** về runtime: id, nhãn, class badge, `available`.
   - `node` và `php` là `available: true`, các runtime khác `false`.
   - `runtimeLabel` dùng dữ liệu từ đây, giữ nguyên chữ ký hàm.
   - Ô chọn runtime ở form tạo site chỉ liệt kê runtime `available`.
4. Chuyển style `.guide-section`, `.guide-table`, `.guide-list` từ `Fail2banGuide.vue` và `ClamavGuide.vue` vào `main.css`, xóa phần scoped bị lặp.
5. Thêm icon `help-circle`, `layers`, `languages` vào `AppIcon.vue`.
6. Tạo các trang và component Help ở help-menu.md, mục 4. Viết nội dung Node, PHP bằng `en` và `vi`. Kiểm tra từng câu với code.
7. Thêm nhóm **Help** vào sidebar. Thêm liên kết từ form tạo site và từ badge runtime.
8. Sửa nhãn "Node (Nuxt, Next..)" thành "Node (Nuxt / Nitro)".

### Giai đoạn 1: Runtime `docker` một service

1. **Kiểu dữ liệu:** mở rộng `SiteRecord.runtime` và thêm `branch` ([architecture.md](./architecture.md), mục 3.1). Form tạo site cho chọn `docker` và nhập branch.
2. **Đọc và kiểm tra manifest:** `panel/server/utils/runtime/`.
   - Phân tích bằng `yaml`.
   - Kiểm tra chặt theo [manifest.md](./manifest.md), mục 2 và 4. Lỗi trả dạng `{ path, message }`. Kết quả là plan có type.
   - Thêm `vitest` và test cho từng quy tắc.
3. **`site-runtime/<slug>.json`:** đọc, ghi atomic, giữ 3 release.
4. **Script:**
   - `site-deploy.sh`, `site-network-ensure.sh`, `site-runtime-stop.sh`;
   - hàm vhost dùng chung: tách phần sinh `server_name` khỏi `write_nginx_node_site`, giữ nguyên output cho site `node` cũ;
   - khóa build chung cho cả VPS, timeout 20 phút.
5. **Vòng đời site cho runtime mới:** `site-create.sh`, `site-suspend.sh`, `site-unsuspend.sh`, `site-delete.sh`, `site-restore.sh`, `site-purge-expired.sh`, `nginx-reload.sh`, `health-check.sh`.
6. **API:**
   - `runtime`, `deploy`, `env-groups` (file thường, quyền `0600`), xem [deploy.md](./deploy.md), mục 6;
   - endpoint dùng `assertNodeSite` mà cần cho runtime mới (resources, routing, logs) chuyển sang kiểm tra theo khả năng.
7. **Giao diện trang site:**
   - thẻ Runtime: service, cổng, release;
   - nút **Deploy** (`SiteOpStreamModal`);
   - tab Env groups;
   - danh sách lỗi manifest kèm link Help.
8. **Help:**
   - trang Docker, `/help/manifest`, `/help/deploy` (`en` và `vi`);
   - icon `file-code`, `rocket`;
   - đặt `docker` thành `available`.
9. **Tài liệu:** `agents.md` (cấu trúc thư mục, quy ước đặt tên) và `README.md` (lệnh SSH cho site docker).

### Giai đoạn 2: Runtime `compose`

- Nhiều service.
- Network theo màu.
- Alias theo tên service.
- Chia resources đều cho service không khai báo.
- Hook `preSwitch` và `postDeploy`.
- Nhiều nhóm biến.
- Kiểm tra "đúng một `public`".
- Help trang Compose, dùng ví dụ app.example.com (API + web).

### Giai đoạn 3: Cách ly

Theo [isolation.md](./isolation.md):

1. Network `dpanel-api`, `dpsite-<slug>-db`. Các nút admin "Allow internal API" và "Database access".
2. **API key theo site (D8):**
   - `siteDomain` bắt buộc;
   - thêm quyền `deploy`;
   - `routing-domains` và `routing-reconcile` kiểm tra đúng site;
   - `update.sh` xóa key không có site và ghi rõ trong log cập nhật;
   - trang API Keys bắt buộc chọn site.
3. **Mã hóa nhóm biến:**
   - sinh `DPANEL_SECRETS_KEY` trong `install.sh` và `update.sh`;
   - chuyển các file đang có sang dạng mã hóa;
   - endpoint `reveal` có ghi sự kiện bảo mật.
4. Cập nhật `docs/api-keys.md`, mục API Keys trong `README.md`, và Help `/help/deploy`.

### Giai đoạn 4: `image`, webhook, rollback

- Runtime `image`: pull image, registry token, `DOCKER_CONFIG` riêng của site.
- Webhook GitHub, có chữ ký và yêu cầu chờ.
- `POST /api/sites/:domain/deploy` cho CI.
- Danh sách release và nút Rollback.
- Tự dọn image không còn thuộc 3 release gần nhất.
- Help trang Image, kèm mẫu GitHub Actions.

### Giai đoạn 5: `static`, tự nhận diện, worker, cron

1. Runtime `static` theo deploy.md, mục 2.
2. Tự nhận diện theo manifest.md, mục 6. Kết quả hiện trên form tạo site để người dùng xác nhận.
3. **Worker:** service không `public`, chạy liên tục, không cần `port`.
4. **Cron (D9):**
   - service `scheduler` mới trong `compose.yml`, theo [manifest.md](./manifest.md), mục 3 "cron";
   - `health-check.sh` và `dpanel health` kiểm tra thêm scheduler.
5. Help trang Static, phần cron và worker trong `/help/manifest`.

### Giai đoạn 6: `node`, `php` theo mô hình mới, xóa code cũ

Không có migrate (D6). Thứ tự:

1. **Preset `node`:**
   - Site `node` mới chạy qua quy trình deploy chung.
   - Image build từ Dockerfile mẫu do dpanel cung cấp (`infra/docker/presets/node/Dockerfile`):
     - `node:22-alpine`;
     - `npm ci` + `npm run build`;
     - chạy `node .output/server/index.mjs` ở `0.0.0.0:3000`.
   - Site chọn runtime `node` luôn dùng plan sinh từ preset, không đọc `dpanel.yml`. Repo có `dpanel.yml` thì form tạo site đề xuất runtime ghi trong manifest.
   - Biến môi trường nằm trong nhóm `app`.
2. **Preset `php` (D7):**
   - Mỗi site một container `dpsite-<slug>-php`, image từ `infra/docker/presets/php/` (dựa trên `infra/docker/php` hiện có).
   - Bind mount `apps/<domain>` để File manager, upload, WordPress ghi file vẫn chạy.
   - nginx phục vụ file tĩnh từ `/var/www/apps/<domain>/public` (repo có `public/`) hoặc `/var/www/apps/<domain>` (không có — WordPress, PHP thuần; chặn dotfile, `vendor/`, `composer.*`), `fastcgi_pass dpsite-<slug>-php:9000` qua network của site.
   - Deploy là git pull + restart container. Không có blue/green.
   - Database vẫn qua "Database access".
3. **Chặn cập nhật khi còn site cũ:**
   - Mọi site tạo theo mô hình mới đều có `site-runtime/<slug>.json`, kể cả site PHP (không có release thì ghi `releases: []`).
   - `update.sh` kiểm tra `sites.json`. Còn site `node` hoặc `php` kiểu cũ (không có `site-runtime/<slug>.json`) thì **dừng cập nhật**.
   - Lưu ý: người dùng nhận toàn bộ giai đoạn 0–6 trong một lần cập nhật. Vì vậy bước kiểm tra này chạy **trước** mọi thao tác khác của `update.sh`, kể cả trước khi đồng bộ file.
   - Thông báo yêu cầu xóa các site đó trước, kèm danh sách site.
   - Không tự xóa.
4. **Xóa code cũ:**
   - `infra/docker/node/` (image dùng chung), `node-env-bridge.sh`, `load-dotenv.*`;
   - `write_node_compose_fragment`, `node_container_build`, `_node_*`, `write_nginx_node_site` (sau khi đã có hàm vhost chung), `write_nginx_php_site`, `is_legacy_node_vhost`, `fix_legacy_nginx_vhosts`, `quarantine_legacy_static_node_vhosts`;
   - `site-rebuild.sh`, `site-app-restart.sh` (thay bằng thao tác trên runtime mới), `migrate-nuxt-to-node.sh`;
   - service `php-fpm` dùng chung trong `compose.yml`;
   - các nhánh `site.runtime === 'node'` hoặc `'php'` kiểu cũ trong panel;
   - `assertNodeSite`;
   - chỉnh sửa `apps/<domain>/.env` trong `site-env.ts`.

   Trước khi xóa, tìm mọi chỗ gọi (`grep`). Chỗ nào còn dùng thì chuyển sang đường mới. Thứ gì còn dùng cho mục đích khác thì giữ lại và nêu trong báo cáo cuối. Không chắc còn dùng hay không thì ghi câu hỏi (D4).
5. **Sửa tài liệu:**
   - `agents.md` (kiến trúc, cấu trúc thư mục, quy ước đặt tên, mục Site Node / Site PHP);
   - `README.md` (lệnh SSH);
   - [README.md](./README.md) của thư mục này (bỏ các dòng đã xử lý ở "Vấn đề đã phát hiện");
   - Help Node và PHP.

## 4. Hỏi và làm nốt phần đã gác

Làm sau khi xong mọi việc rõ ràng của giai đoạn 0–6.

1. Đọc phần "Câu hỏi chờ" trong `decision-log.md`. Câu nào về sau đã rõ nhờ **thông tin tìm thấy** trong code hoặc tài liệu (không phải do agent tự chọn) thì chuyển xuống "Đã trả lời", ghi nguồn.
2. Hỏi người dùng **tất cả câu còn lại trong một lần**:
   - mỗi câu nêu tình huống ngắn gọn, các hướng, đề xuất kèm lý do;
   - mỗi câu nêu phần việc đang bị gác lại.
3. Chờ trả lời. Ghi câu trả lời vào decision-log (chuyển xuống "Đã trả lời"), rồi làm nốt các phần đã gác.
4. Trong lúc làm nốt mà phát sinh câu hỏi mới thì lặp lại bước 2–3.

## 5. Rà soát cuối

Làm sau mục 4. Chỉ đọc code, không chạy lệnh kiểm tra (D3).

1. **Khớp tài liệu.**
   - Từng mục trong `manifest.md`, `deploy.md`, `isolation.md`, `architecture.md`, `help-menu.md` đã có code tương ứng.
   - Chỗ khác với tài liệu mà rõ bên nào đúng: sửa bên sai.
   - Chỗ cần chọn: ghi câu hỏi và hỏi trong báo cáo cuối (mục 6).
2. **Bảo mật.**
   - Đi qua từng dòng của manifest.md, mục 4 và isolation.md.
   - Tìm đường vòng: symlink, `..`, tên service lạ, tag lạ, header webhook, key của site khác.
   - Kiểm tra không còn chỗ nào in secret.
3. **Code cũ còn sót.** `grep` các tên đã xóa ở giai đoạn 6: `node-<slug>`, `compose.d/node-`, `assertNodeSite`, `php-fpm`, `site-rebuild`, `badge-node`.
4. **Vòng đời.** Với mỗi runtime, đọc theo luồng tạo → deploy → đổi env → suspend → unsuspend → delete → restore → purge. Không được bỏ sót container, network, image, file.
5. **Đồng thời và lỗi.**
   - Hai deploy cùng lúc, webhook trong lúc deploy, nginx bị tạo lại, deploy dở thì VPS khởi động lại.
   - Lỗi ở từng bước của deploy.md, mục 2 đều giữ được release cũ.
6. **i18n.** Mọi chuỗi Help có đủ `en` và `vi`, không còn chuỗi cứng trong trang Help.
7. **TypeScript.** Không `any`, không `@ts-ignore`. Import đủ, không thừa. Type API khớp giữa server và trang.
8. **Unit test.** Test bao phủ đủ các quy tắc kiểm tra manifest và các hàm thuần đã nêu ở D5.

## 6. Báo cáo cuối

Viết vào khung chat, ngắn gọn:

1. Đã làm gì theo từng giai đoạn, kèm danh sách file đổi, thêm, xóa.
2. Các câu hỏi đã hỏi và cách đã làm theo câu trả lời (từ `decision-log.md`).
3. Vấn đề phát hiện khi rà soát:
   - đã sửa gì;
   - còn gì chưa sửa và vì sao;
   - vấn đề cần người dùng quyết định thì hỏi luôn ở đây.
4. Lệnh người dùng cần tự chạy trên máy dev, theo thứ tự: `npm install`, `npm test`, `npm run build` trong `panel/`, `bash -n` và `shellcheck` cho script.
5. Kịch bản thử tay trên VPS, theo thứ tự:
   1. xóa site cũ;
   2. `dpanel update`;
   3. tạo key theo site;
   4. deploy app.example.com (`compose`);
   5. thử sai cổng, rollback, webhook, suspend, delete, restore;
   6. tạo site PHP và Node mới.
6. Việc người dùng phải làm thủ công:
   - tạo lại API key cho các app (ví dụ app.example.com);
   - lưu `DPANEL_SECRETS_KEY`;
   - xóa site cũ trước khi update.
