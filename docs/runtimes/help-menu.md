# Menu Help

## 1. Mục tiêu

Người dùng mở **Help** trên panel và trả lời được ba câu hỏi trong vài phút, không cần đọc code:

1. Dự án của tôi nên chọn runtime nào?
2. Repo của tôi cần có gì, cấu hình ra sao?
3. Deploy lỗi thì xem ở đâu, sửa thế nào?

Nội dung ngắn gọn:
- mỗi ý một dòng;
- ví dụ cấu hình chép được ngay;
- không giải thích kiến trúc bên trong dpanel.

Help song ngữ **tiếng Anh** (`en`, mặc định) và **tiếng Việt** (`vi`) qua `@nuxtjs/i18n`.
- Hiện chỉ Help dùng i18n. Các trang khác của panel giữ tiếng Anh, sau này mới chuyển.
- Nội dung mẫu ở mục 6 viết bằng tiếng Anh. Agent dịch sang tiếng Việt: ngắn gọn, tự nhiên, giữ nguyên tên nút, tên file, lệnh và khóa cấu hình.

## 2. Vị trí và route

Thêm một nhóm cuối sidebar trong `panel/layouts/default.vue`, sau nhóm **Security**, cùng mẫu với các nhóm khác (`nav-section` và `SidebarNavLink`):

```
Help
  Choose a runtime      /help
  Runtimes              /help/runtimes          (danh sách, mở từng runtime ở /help/runtimes/<id>)
  dpanel.yml            /help/manifest          (hiện từ giai đoạn 1)
  Deploy & env          /help/deploy            (hiện từ giai đoạn 1)
```

- Icon nhóm và các mục: thêm vào `panel/components/AppIcon.vue` các icon `help-circle` (nhóm, "Choose a runtime"), `layers` (Runtimes), `file-code` (dpanel.yml), `rocket` (Deploy & env), `languages` (nút đổi ngôn ngữ). Nét vẽ cùng kiểu với icon hiện có (stroke, viewBox 24).
- Nhãn nhóm Help và các mục con lấy từ i18n. Nhãn các nhóm khác của sidebar giữ nguyên chữ cứng tiếng Anh.
- `presenceSections` trong layout không cần thêm `help`, vì trang Help không poll dữ liệu.
- Trang Help chỉ là nội dung tĩnh, không gọi API, nên không cần skeleton.
- Middleware `auth.global.ts` vẫn áp dụng: phải đăng nhập mới xem được.

### Liên kết từ các trang khác

| Trang | Liên kết |
|---|---|
| `websites/create.vue` | Dưới ô Runtime: "Not sure? **Choose a runtime**" → `/help` |
| `websites/[domain]/index.vue` | Badge runtime bấm được → `/help/runtimes/<runtime>` |
| Lỗi kiểm tra `dpanel.yml` (từ giai đoạn 1) | Mỗi lỗi có link → `/help/manifest#<mục>` |
| Lỗi deploy (từ giai đoạn 1) | Link "Troubleshooting" → `/help/runtimes/<runtime>#troubleshooting` |

## 3. i18n

**Cấu hình `@nuxtjs/i18n`** trong `panel/nuxt.config.ts`:
- `strategy: 'no_prefix'`: URL không đổi theo ngôn ngữ;
- `defaultLocale: 'en'`;
- `locales`: `en` (`en-US`, "English") và `vi` (`vi-VN`, "Tiếng Việt");
- `detectBrowserLanguage`: `{ useCookie: true, cookieKey: 'dpanel_locale', alwaysRedirect: false, fallbackLocale: 'en' }`.

Chọn phiên bản module tương thích với phiên bản Nuxt của `panel/`. Ghi phiên bản đã chọn trong báo cáo cuối.

**Nút đổi ngôn ngữ:**
- Component `LocaleToggle.vue`, đặt trong `sidebar-head` cạnh `ThemeToggle`, cùng kiểu nút (`IconButton` + icon `languages`, tooltip tên ngôn ngữ).
- Bấm thì chuyển giữa `en` và `vi`. Lựa chọn lưu trong cookie.

**Hai loại chuỗi:**

| Loại | Đặt ở | Ví dụ |
|---|---|---|
| Chuỗi giao diện ngắn | `panel/i18n/locales/en.json`, `vi.json`, khóa theo tiền tố `help.*`, `nav.help.*`, `locale.*` | Tiêu đề trang, nhãn sidebar, tên các phần ("Use for", "Troubleshooting"), "Copy", "Not available yet" |
| Nội dung dài có cấu trúc | `panel/utils/help/content.en.ts`, `content.vi.ts`, cùng kiểu `HelpContent` (mục 5) | Nội dung từng runtime, bảng chọn runtime |

- Trang Help lấy nội dung theo `locale` hiện tại qua một hàm `useHelpContent()`.
- Thiếu bản `vi` của một mục thì dùng bản `en`.
- **Hai file nội dung có cùng kiểu**, nên thiếu trường thì TypeScript báo lỗi.
- Khóa JSON của `en.json` và `vi.json` phải trùng nhau. Rà soát cuối kiểm tra điều này.

**Mở rộng sau này:** các trang khác chuyển dần sang `$t()` với tiền tố theo trang (`websites.*`, `databases.*`...). Không cần thay đổi cấu hình.

## 4. Cấu trúc code

| File | Nhiệm vụ |
|---|---|
| `panel/utils/runtimes.ts` | **Nguồn duy nhất** về runtime: id, class badge, `available` (đã triển khai chưa). `runtimeLabel.ts` đọc từ đây (gộp vào hoặc gọi lại). Ô chọn runtime ở form tạo site chỉ liệt kê runtime `available` |
| `panel/utils/help/types.ts` | Kiểu `HelpContent`, `HelpRuntime`, ... (mục 5) |
| `panel/utils/help/content.en.ts`, `content.vi.ts` | Nội dung Help theo ngôn ngữ |
| `panel/composables/useHelpContent.ts` | Trả nội dung theo `locale` hiện tại, thiếu `vi` thì dùng `en` |
| `panel/components/LocaleToggle.vue` | Nút đổi ngôn ngữ |
| `panel/i18n/locales/en.json`, `vi.json` | Chuỗi giao diện ngắn |
| `panel/components/help/HelpRuntimeView.vue` | Hiển thị một runtime theo dữ liệu |
| `panel/components/help/HelpCodeBlock.vue` | Khối code có nút Copy (dùng `useCopyText` hiện có) |
| `panel/pages/help/index.vue` | Choose a runtime |
| `panel/pages/help/runtimes/index.vue` | Danh sách runtime (thẻ) |
| `panel/pages/help/runtimes/[id].vue` | Chi tiết một runtime. Id lạ hoặc chưa `available` → trang báo "Not available yet" và link về danh sách |
| `panel/pages/help/manifest.vue` | Tham chiếu `dpanel.yml` (giai đoạn 1) |
| `panel/pages/help/deploy.vue` | Deploy, rollback, nhóm biến (giai đoạn 1) |

**Style:**
- `Fail2banGuide.vue` và `ClamavGuide.vue` đang lặp cùng một bộ style scoped `.guide-section`, `.guide-table`, `.guide-list`.
- Chuyển bộ style này vào `panel/assets/css/main.css` làm class dùng chung. Hai guide cũ và trang Help cùng dùng.
- Xóa phần scoped bị lặp.
- Các control khác theo bảng quy chuẩn UI trong `agents.md`.

## 5. Kiểu dữ liệu nội dung

```ts
export type RuntimeId = 'node' | 'php' | 'docker' | 'compose' | 'image' | 'static'

export type HelpContent = {
  chooser: { project: string; runtime: RuntimeId }[]     // bảng ở /help, theo thứ tự ưu tiên
  quickStart: string[]
  runtimes: Partial<Record<RuntimeId, HelpRuntime>>     // chỉ runtime đã có nội dung
  // giai đoạn 1 thêm: manifest, deploy (kiểu do agent định nghĩa, cùng nguyên tắc)
}

export type HelpCode = {
  lang: 'yaml' | 'bash' | 'dockerfile' | 'text'
  code: string
}

export type HelpRuntime = {
  id: RuntimeId
  summary: string                       // 1 câu: runtime này là gì
  useFor: string[]                      // dự án nào nên chọn
  notFor: string[]                      // dự án nào không nên chọn, kèm runtime thay thế
  repoNeeds: string[]                   // repo phải có gì
  setup: { title: string; text?: string; code?: HelpCode }[]   // các bước cấu hình, theo thứ tự
  port: string                          // app phải lắng nghe ở đâu
  env: string                           // biến môi trường đặt ở đâu
  deploy: string[]                      // deploy, cập nhật code thế nào
  troubleshooting: { problem: string; fix: string }[]
}
```

Trang chi tiết hiển thị theo thứ tự:
1. Summary.
2. Use for / Not for.
3. Your repo needs.
4. Setup.
5. Port and env.
6. Deploy.
7. Troubleshooting (`id="troubleshooting"`).

Mỗi phần là một `<details class="guide-section">`. Phần 1–4 mở sẵn. Tên các phần lấy từ i18n (`help.section.*`).

`code` trong `HelpCode` giống nhau ở hai ngôn ngữ. Chỉ dịch comment trong code khi thật cần.

## 6. Nội dung

Mục 6.x dưới đây là nội dung mẫu bằng tiếng Anh. Bản `vi` dịch từ đây.

### 6.1. `/help`: Choose a runtime

Một bảng quyết định, đọc từ trên xuống và dừng ở dòng đầu tiên khớp:

| Your project | Runtime |
|---|---|
| Nuxt app (build creates `.output/server/index.mjs`) | **Node** |
| Laravel, WordPress, plain PHP | **PHP** |
| Has a `Dockerfile`, one service (Go, Python, Rust, Next.js…) | **Docker** |
| Several services in one repo (API + web, worker…) | **Compose** |
| CI already builds an image (GHCR, Docker Hub) | **Image** |
| Only HTML/CSS/JS, or a SPA built to `dist/` | **Static** |

Dưới bảng là ba dòng **Quick start**:
1. Create website → enter domain → pick runtime.
2. Connect GitHub repo (optional for PHP).
3. Deploy (Node: Rebuild), then open the domain.

Chỉ hiện các dòng có runtime `available`. Dòng chưa có thì ẩn, không ghi "coming soon".

### 6.2. Node (có ngay, giai đoạn 0)

- **Summary:** Runs a Nuxt / Nitro server in a shared Node 22 container.
- **Use for:** Nuxt 3/4 apps; any app whose build outputs `.output/server/index.mjs`.
- **Not for:**
  - Next.js, Express without Nitro → use **Docker**. Trước khi runtime Docker `available`, dòng này ghi "not supported yet".
  - Several services → use **Compose**.
- **Your repo needs:**
  - `package.json` at the repo root;
  - a `build` script;
  - the build creates `.output/server/index.mjs`.
- **Setup:**
  1. Create website → Runtime **Node** → paste the GitHub URL (private repo: add a token).
  2. Open the site → **Env** → add your variables.
  3. Click **Rebuild**.
- **Port:** dpanel sets `HOST=0.0.0.0` and `PORT=3000`. Do not hard-code another port.
- **Env:** Website → **Env** (`apps/<domain>/.env`). After changing env, click **Restart** (no rebuild needed unless the value is used at build time).
- **Deploy:** **Pull latest commit**, then **Rebuild**. The site returns 502 while it builds.
- **Troubleshooting:**

| Problem | Fix |
|---|---|
| 502 right after create | Build not done yet. Open the Rebuild log and wait. |
| "missing .output/server/index.mjs" | The build is not Nuxt/Nitro, or `build` script is wrong. Use **Docker** for other frameworks. |
| App starts but 502 | App listens on `127.0.0.1` or another port. Use `HOST` / `PORT` from env. |
| `npm install` fails | Commit `package-lock.json`; check Node 22 compatibility. |

### 6.3. PHP (có ngay, giai đoạn 0)

- **Summary:** Serves PHP files with the shared PHP-FPM container.
- **Use for:** Laravel, WordPress, plain PHP.
- **Not for:** apps that need a long-running PHP process (Swoole, RoadRunner) → use **Docker**.
- **Your repo needs:**
  - a `public/` folder with `index.php` (the web root);
  - WordPress: put WordPress inside `public/`.
- **Setup:**
  1. Create website → Runtime **PHP** → optional GitHub URL.
  2. Upload files with **Files**, or pull from GitHub.
  3. Create a database (MariaDB → Create database) and link it to this website.
- **Port:** none, nginx talks to PHP-FPM.
- **Env:** your app's own config file (`.env` for Laravel, `wp-config.php` for WordPress) inside the site folder.
- **Deploy:** **Pull latest from GitHub**. No build step: dpanel does not run `composer install` or `npm run build` for PHP sites.
- **Troubleshooting:**

| Problem | Fix |
|---|---|
| 404 on every page | Files are not inside `public/`. |
| 403 / cannot write uploads | Use **Fix permissions** on the site page. |
| Database connection refused | Host is `mariadb`, port `3306`; use the user created for this site. |

Trước khi chốt nội dung PHP, agent kiểm tra lại các nhận định ở trên với code. Ví dụ: có thật là dpanel không chạy `composer install` không; tên nút **Fix permissions** đúng chưa; host database đúng chưa. Câu nào sai thì sửa theo code.

### 6.4. Docker (giai đoạn 1)

- **Summary:** Builds your `Dockerfile` and runs one container. Any language.
- **Use for:** Go, Python, Rust, Java, Next.js (standalone), Express.
- **Your repo needs:**
  - a `Dockerfile`;
  - `dpanel.yml` (optional: without it dpanel suggests settings);
  - the app listens on `0.0.0.0:<port>`.
- **Setup:** minimal `dpanel.yml` (ví dụ "docker: Go API" trong [manifest.md](./manifest.md)), then add env in the **Env groups** tab, then **Deploy**.
- **Troubleshooting:**
  - "Health check failed" → wrong `port`, app listens on `127.0.0.1`, or `health.path` returns an error.
  - Build out of memory → use **Image** runtime with CI.

### 6.5. Compose (giai đoạn 2)

- **Summary:** Several services from one repo; one is public, the others are internal.
- **Key points:**
  - exactly one `public: true`;
  - services call each other by name (`http://api:3000`);
  - build args must not contain secrets.
- **Example:** Winior (copy from [manifest.md](./manifest.md)).

### 6.6. Image (giai đoạn 4)

- **Summary:** Runs an image your CI already built. Nothing is built on the server.
- **Setup:**
  - a GitHub Actions snippet that pushes to GHCR;
  - a `curl` call to `POST /api/sites/<domain>/deploy` with a site deploy key;
  - a registry token for private images.

### 6.7. Static (giai đoạn 5)

- **Summary:** nginx serves files directly. No container.
- **Key points:** `static.output`, `spa: true` for client-side routing, optional build command.

### 6.8. `/help/manifest` và `/help/deploy` (giai đoạn 1)

- `/help/manifest`:
  - tóm tắt [manifest.md](./manifest.md) mục 1–5 theo góc nhìn người dùng: bảng trường, ví dụ, các điều không được phép;
  - mỗi trường có anchor (`#services-port`, `#health`, ...) để link từ lỗi kiểm tra.
- `/help/deploy`:
  - các bước deploy bằng lời đơn giản;
  - rollback;
  - nhóm biến;
  - webhook GitHub (cách dán URL và secret vào repo GitHub);
  - "lose `DPANEL_SECRETS_KEY` = lose secrets" (từ giai đoạn 3).

## 7. Quy tắc cập nhật

- Runtime chuyển sang `available` trong `panel/utils/runtimes.ts` thì trong **cùng thay đổi** phải có nội dung Help đầy đủ cho runtime đó, **cả `en` và `vi`**. Thiếu Help thì chưa coi là xong giai đoạn.
- Giai đoạn 6 làm lại Node và PHP: viết lại mục 6.2, 6.3 theo hành vi mới. Ví dụ: Node không còn 502 khi build; env nằm trong nhóm `app`; PHP chạy container riêng.
- Đổi hành vi runtime (cổng mặc định, nút, đường dẫn env, lệnh build) thì sửa Help trong cùng thay đổi.
- Nội dung Help chỉ mô tả cái đã chạy được. Không quảng cáo tính năng chưa làm.
- Giới hạn độ dài:
  - mỗi gạch đầu dòng tối đa khoảng 20 từ;
  - mỗi bảng Troubleshooting tối đa 6 dòng;
  - nội dung dài hơn thì tách trang, không kéo dài một trang.
