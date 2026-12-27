import type { HelpContent } from './types'
import {
  CODE_COMPOSE_API_WEB,
  CODE_CRON_WORKER,
  CODE_CURL_DEPLOY,
  CODE_DOCKER_GO,
  CODE_GITHUB_ACTIONS,
  CODE_IMAGE_MANIFEST,
  CODE_PHP_DB,
  CODE_PHP_TREE,
  CODE_SITE_KEY_ENV,
  CODE_STATIC_PLAIN,
  CODE_STATIC_SPA,
  CODE_WEBHOOK
} from './content.en'

const contentVi: HelpContent = {
  chooser: [
    { project: 'App Nuxt (build tạo ra .output/server/index.mjs)', runtime: 'node' },
    { project: 'Laravel, WordPress, PHP thuần', runtime: 'php' },
    { project: 'Có Dockerfile, một service (Go, Python, Rust, Next.js…)', runtime: 'docker' },
    { project: 'Nhiều service trong một repo (API + web, worker…)', runtime: 'compose' },
    { project: 'CI đã build sẵn image (GHCR, Docker Hub)', runtime: 'image' },
    { project: 'Chỉ HTML/CSS/JS, hoặc SPA build ra dist/', runtime: 'static' }
  ],
  quickStart: [
    'Create website → nhập domain → chọn runtime.',
    'Kết nối repo GitHub (PHP không bắt buộc).',
    'Bấm Deploy, rồi mở domain.'
  ],
  runtimes: {
    node: {
      id: 'node',
      summary: 'Build app Nuxt / Nitro thành container riêng bằng preset Node 22 của dpanel.',
      useFor: ['App Nuxt 3/4.', 'App bất kỳ có build ra .output/server/index.mjs.'],
      notFor: [
        'Next.js, Express không dùng Nitro → dùng Docker.',
        'Nhiều service (API + web, worker) → dùng Compose.'
      ],
      repoNeeds: [
        'package.json ở gốc repo.',
        'Có script build (npm run build).',
        'Build tạo ra .output/server/index.mjs.',
        'Đã commit package-lock.json (dpanel chạy npm ci).'
      ],
      setup: [
        {
          title: 'Tạo site',
          text: 'Create website → Runtime Node → dán URL GitHub. Repo private: bấm Get deploy key, thêm key vào GitHub (chỉ đọc), rồi Create & deploy.'
        },
        {
          title: 'Thêm biến',
          text: 'File .env ở gốc repo được nạp tự động mỗi lần deploy. Cần ghi đè hoặc giữ secret ngoài git: mở site → Env groups → nhóm app → thêm biến.'
        },
        { title: 'Deploy', text: 'Bấm Deploy và theo dõi log.' }
      ],
      port: 'dpanel đặt HOST=0.0.0.0 và PORT=3000. Không cố định cổng khác trong code.',
      env: '.env ở gốc repo (nạp mỗi lần Deploy, theo commit của release) + Website → Env groups → app (thắng .env). Đổi .env thì Deploy lại; đổi Env groups thì lưu kèm "Apply now" (không build lại).',
      deploy: [
        'Deploy kéo nhánh, build image mới, kiểm tra sống, rồi mới chuyển traffic.',
        'Site vẫn chạy trong lúc build. Build lỗi thì giữ bản đang chạy.',
        'Các bản cũ nằm ở Releases, có nút Rollback.'
      ],
      troubleshooting: [
        {
          problem: 'Permission denied (publickey)',
          fix: 'Repo private: thêm deploy key vào GitHub. Xem Help → Deploy → Repo private.'
        },
        {
          problem: 'Health check failed',
          fix: 'App phải lắng nghe 0.0.0.0:3000. Đọc HOST và PORT từ env.'
        },
        {
          problem: '"missing .output/server/index.mjs"',
          fix: 'Không phải Nuxt/Nitro, hoặc script build sai. Framework khác thì dùng Docker.'
        },
        { problem: 'npm ci lỗi', fix: 'Commit package-lock.json; kiểm tra tương thích Node 22.' },
        { problem: 'Build hết RAM', fix: 'Thêm swap cho VPS, hoặc build trên CI và dùng Image.' },
        {
          problem: 'Biến rỗng lúc build',
          fix: 'Env groups chỉ có lúc chạy (.env của repo có cả lúc build nếu .dockerignore không loại nó). Đọc giá trị lúc chạy (runtimeConfig), không đọc lúc build.'
        }
      ]
    },
    php: {
      id: 'php',
      summary: 'Chạy file PHP bằng container PHP-FPM 8.3 riêng của site.',
      useFor: ['Laravel, WordPress, PHP thuần.'],
      notFor: ['App cần tiến trình PHP chạy liên tục (Swoole, RoadRunner) → dùng Docker.'],
      repoNeeds: [
        'index.php ở gốc (WordPress, PHP thuần) hoặc trong public/ (Laravel). Không cần chuyển code: có public/ thì nginx phục vụ public/, không có thì phục vụ gốc repo — chọn lại mỗi lần Deploy.',
        'Web root = gốc repo: dotfile (.env, .git), vendor/, node_modules/, composer.json/lock và package.json bị nginx chặn.',
        'Gói Composer: commit vendor/ hoặc tải lên.'
      ],
      setup: [
        { title: 'Tạo site', text: 'Create website → Runtime PHP → URL GitHub (không bắt buộc).' },
        { title: 'Đưa file lên', text: 'Tải lên bằng File manager, hoặc bấm Deploy để kéo từ GitHub.', code: CODE_PHP_TREE },
        {
          title: 'Database (tùy chọn)',
          text: 'Trang site → Integrations → Database access → On. Rồi MariaDB → Create database và gắn với website này.',
          code: CODE_PHP_DB
        }
      ],
      port: 'Không có. nginx nói chuyện với container PHP-FPM của site.',
      env: 'File cấu hình của chính app trong thư mục site (.env của Laravel, wp-config.php của WordPress).',
      deploy: [
        'Deploy kéo commit mới nhất từ GitHub rồi khởi động lại PHP.',
        'Không có bước build: dpanel không chạy composer install hay npm run build cho site PHP.',
        'File tải lên bằng File manager có hiệu lực ngay.'
      ],
      troubleshooting: [
        {
          problem: 'Permission denied (publickey)',
          fix: 'Repo private: thêm deploy key vào GitHub. Xem Help → Deploy → Repo private.'
        },
        {
          problem: '404 ở mọi trang',
          fix: 'Xem dòng "Document root" trong deploy log. Có thư mục public/ thừa (không có index.php) cạnh index.php ở gốc thì xóa nó rồi Deploy lại.'
        },
        { problem: '403 / không ghi được upload', fix: 'Bấm Fix permissions trên trang site.' },
        {
          problem: 'Không kết nối được database',
          fix: 'Bật Database access. Host mariadb, cổng 3306, user tạo cho site này.'
        },
        { problem: '502 Bad Gateway', fix: 'Container PHP không chạy. Bấm Deploy lại.' },
        { problem: 'Class not found (Composer)', fix: 'Thiếu vendor/. Commit hoặc tải lên.' }
      ]
    },
    docker: {
      id: 'docker',
      summary: 'Build Dockerfile của bạn và chạy một container. Ngôn ngữ nào cũng được.',
      useFor: ['Go, Python, Rust, Java.', 'Next.js (output standalone), Express.'],
      notFor: [
        'Nhiều service → dùng Compose.',
        'VPS nhỏ không build nổi → build trên CI và dùng Image.'
      ],
      repoNeeds: [
        'Một Dockerfile.',
        'dpanel.yml ở gốc repo (không có thì dpanel gợi ý cấu hình khi Create).',
        'App lắng nghe 0.0.0.0:<cổng>.'
      ],
      setup: [
        { title: 'Thêm dpanel.yml', text: 'Ví dụ tối thiểu cho Go API:', code: CODE_DOCKER_GO },
        { title: 'Thêm biến', text: 'Trang site → Env groups → thêm các nhóm ghi trong env: [...].' },
        { title: 'Deploy', text: 'Bấm Deploy. Sửa các lỗi dpanel.yml hiện ra rồi Deploy lại.' }
      ],
      port: 'Cổng ghi trong dpanel.yml (services.<name>.port), trên 0.0.0.0 trong container.',
      env: '.env ở gốc repo (nạp mỗi lần Deploy) + Env groups trên trang site (thắng .env). Build args không bí mật: chúng nằm trong image.',
      deploy: [
        'Deploy build image mới và chạy cạnh bản đang chạy.',
        'Chỉ chuyển traffic khi health check đạt.',
        'Rollback chạy lại image cũ, không build lại.'
      ],
      troubleshooting: [
        {
          problem: 'Permission denied (publickey)',
          fix: 'Repo private: thêm deploy key vào GitHub. Xem Help → Deploy → Repo private.'
        },
        {
          problem: 'Health check failed',
          fix: 'Sai cổng, app nghe 127.0.0.1, hoặc health.path trả lỗi.'
        },
        { problem: 'Lỗi dpanel.yml', fix: 'Mỗi lỗi có link tới đúng trường trong tham chiếu dpanel.yml.' },
        { problem: 'Build hết RAM', fix: 'Dùng runtime Image và build trên CI.' },
        { problem: 'Build quá 20 phút', fix: 'Cache dependency trong Dockerfile, hoặc build trên CI.' }
      ]
    },
    compose: {
      id: 'compose',
      summary: 'Nhiều service từ một repo; một service công khai, các service khác dùng nội bộ.',
      useFor: ['API + web, worker chạy nền, service nội bộ.'],
      notFor: [
        'Chỉ một service → dùng Docker.'
      ],
      repoNeeds: [
        'Mỗi service một Dockerfile (hoặc một file với các stage build.target).',
        'dpanel.yml có runtime: compose, tối đa 6 service. docker-compose.yml của bạn không bao giờ được chạy.',
        'Đúng một service có public: true.'
      ],
      setup: [
        { title: 'Ví dụ: API + web', text: 'Các service gọi nhau bằng tên: http://api:3000.', code: CODE_COMPOSE_API_WEB },
        { title: 'Env groups', text: 'Tạo mỗi service một nhóm (api, web) trên trang site.' },
        {
          title: 'Gọi API dpanel',
          text: 'Trang site → Integrations: bật Internal API và tạo site key. Xem Help → Deploy → API key theo site.'
        },
        { title: 'Deploy', text: 'Bấm Deploy. Mọi service chạy xong mới chuyển traffic.' }
      ],
      port: 'Mỗi service nghe cổng riêng trên 0.0.0.0. Chỉ service public nhận traffic.',
      env: 'Service có build nhận .env ở gốc repo; mỗi service thêm một hoặc nhiều env group (env: [api]), env group thắng .env. Build args không được chứa secret.',
      deploy: [
        'Mọi service của một release được build, chạy và kiểm tra cùng nhau.',
        'Hook preSwitch (vd migration) chạy trước khi chuyển traffic; lỗi thì giữ release cũ.',
        'Hook postDeploy chạy sau khi chuyển; lỗi chỉ là cảnh báo.'
      ],
      troubleshooting: [
        {
          problem: 'Permission denied (publickey)',
          fix: 'Repo private: thêm deploy key vào GitHub. Xem Help → Deploy → Repo private.'
        },
        { problem: '"exactly one public service"', fix: 'Chỉ đặt public: true cho một service.' },
        { problem: 'web không gọi được api', fix: 'Dùng tên service và cổng của nó: http://api:3000.' },
        { problem: 'Không vào được MariaDB', fix: 'Admin bật Database access; host là mariadb.' },
        { problem: 'Không gọi được API dpanel', fix: 'Thêm networks: [dpanel-api] và nhờ admin bật Internal API.' },
        { problem: 'Cần Redis', fix: 'Khai báo service redis riêng, có volume.' }
      ]
    },
    image: {
      id: 'image',
      summary: 'Chạy image do CI build sẵn. Server không build gì.',
      useFor: ['VPS nhỏ không build nổi.', 'Nhóm đã đẩy image lên GHCR hoặc Docker Hub.'],
      notFor: ['Chưa có CI → dùng Docker và build trên VPS.'],
      repoNeeds: [
        'dpanel.yml có runtime: image và services.<name>.image (không có tag).',
        'CI đẩy <image>:<tag> rồi gọi API deploy.'
      ],
      setup: [
        { title: 'dpanel.yml', code: CODE_IMAGE_MANIFEST },
        {
          title: 'Key cho CI',
          text: 'Trang site → Integrations → Site API key → quyền Deploy. Lưu key và secret vào secret của CI.'
        },
        { title: 'GitHub Actions', text: 'Build, đẩy lên GHCR, rồi gọi dpanel:', code: CODE_GITHUB_ACTIONS },
        {
          title: 'Image private',
          text: 'Trang site → Integrations → Private registry → server (ghcr.io), user, token có quyền read:packages.'
        }
      ],
      port: 'Cổng ghi trong dpanel.yml, trên 0.0.0.0 trong container.',
      env: 'Env groups trên trang site, giống Docker.',
      deploy: [
        'CI gửi {"tag": "<sha>"}; dpanel pull tag đó và chuyển sau khi health check đạt.',
        'Nút Deploy trên panel: nhập tag, hoặc để trống để dùng lại tag gần nhất.',
        'Tag hợp lệ: chữ, số, _ . - (tối đa 128).'
      ],
      troubleshooting: [
        { problem: 'pull access denied', fix: 'Thêm registry token trên trang site, hoặc để image public.' },
        { problem: 'API deploy trả 401 / 403', fix: 'Dùng key quyền deploy tạo cho đúng site này.' },
        { problem: 'Health check failed', fix: 'Sai cổng, hoặc app nghe 127.0.0.1.' }
      ]
    },
    static: {
      id: 'static',
      summary: 'nginx phục vụ thẳng file của bạn. Không có container.',
      useFor: ['HTML/CSS/JS thuần.', 'SPA (Vite, Vue, React) build ra một thư mục.', 'Trang tài liệu.'],
      notFor: ['Cần tiến trình server → dùng Node hoặc Docker.'],
      repoNeeds: [
        'dpanel.yml có runtime: static.',
        'static.output: thư mục cần phục vụ (mặc định: gốc repo).',
        'static.build tùy chọn, chạy trong container node:22-alpine.'
      ],
      setup: [
        { title: 'Vite SPA', code: CODE_STATIC_SPA },
        { title: 'HTML thuần', code: CODE_STATIC_PLAIN },
        { title: 'Deploy', text: 'Bấm Deploy. Mỗi lần deploy là một thư mục release mới; chuyển tức thì.' }
      ],
      port: 'Không có. nginx phục vụ thư mục output.',
      env: 'Không có env lúc chạy. Giá trị lúc build phải nằm trong repo (chúng lộ ra file public).',
      deploy: [
        'spa: true trả index.html cho URL không khớp file (routing phía client).',
        'Rollback chuyển về thư mục release cũ.'
      ],
      troubleshooting: [
        {
          problem: 'Permission denied (publickey)',
          fix: 'Repo private: thêm deploy key vào GitHub. Xem Help → Deploy → Repo private.'
        },
        { problem: '404 khi tải lại trang', fix: 'Đặt spa: true cho routing phía client.' },
        { problem: 'Trang trắng / sai thư mục', fix: 'Kiểm tra static.output (vd dist).' },
        { problem: 'Build lỗi', fix: 'Commit file lock; build chạy bằng Node 22.' }
      ]
    }
  },
  manifest: {
    intro: [
      'dpanel.yml nằm ở gốc repo. dpanel đọc file này mỗi lần deploy.',
      'Khóa lạ là lỗi. Sửa file, commit, rồi Deploy lại.',
      'Site Node và PHP không cần file này.'
    ],
    sections: [
      {
        id: 'structure',
        title: 'Cấu trúc',
        open: true,
        table: {
          head: ['Khóa', 'Giá trị'],
          rows: [
            ['version', '1 (bắt buộc)'],
            ['runtime', 'docker | compose | image | static'],
            ['services', 'Bắt buộc với docker, compose, image'],
            ['static', 'Chỉ cho runtime static'],
            ['hooks', 'Tùy chọn: preSwitch, postDeploy'],
            ['cron', 'Tùy chọn: job định kỳ (tối đa 10)']
          ]
        },
        list: ['Kích thước file: tối đa 64 KB.', 'docker và image: đúng 1 service. compose: tối đa 6.']
      },
      {
        id: 'services',
        title: 'services.<name>',
        open: true,
        list: [
          'Tên: chữ thường, số, gạch ngang; bắt đầu bằng chữ; tối đa 31 ký tự.',
          'Mỗi service là một container trong mỗi release.'
        ],
        table: {
          head: ['Trường', 'Mặc định', 'Ý nghĩa'],
          rows: [
            ['build.context', '.', 'Thư mục build, nằm trong repo'],
            ['build.dockerfile', 'Dockerfile', 'Tính từ gốc repo, nằm trong repo'],
            ['build.target', '—', 'Stage của multi-stage build'],
            ['build.args', '—', 'Giá trị viết thẳng (không bí mật)'],
            ['image', '—', 'Chỉ runtime image: registry/owner/name, không tag'],
            ['port', '—', 'Cổng trong container; bắt buộc nếu public'],
            ['public', 'false', 'nginx chuyển traffic vào đây; đúng một service'],
            ['health.path', '—', 'Phải trả 2xx/3xx; không có thì chỉ cần phản hồi HTTP'],
            ['health.timeout', '60', 'Giây, 5–600'],
            ['command', 'CMD của image', 'Mảng chuỗi'],
            ['env', '[]', 'Tên các env group'],
            ['resources.memory', 'chia từ site', 'vd 256m, 1g'],
            ['resources.cpus', 'chia từ site', 'vd 0.5'],
            ['volumes', '—', 'tên: /đường/dẫn/trong/container (tối đa 5)'],
            ['networks', '[]', 'Chỉ dpanel-api']
          ]
        }
      },
      {
        id: 'services-build',
        title: 'build',
        list: [
          'context và dockerfile phải nằm trong repo.',
          'build.args nằm trong image. Không bao giờ đặt secret ở đây.'
        ]
      },
      {
        id: 'services-image',
        title: 'image',
        list: [
          'Chỉ dùng với runtime: image, thay cho build.',
          'Dạng registry/owner/name, vd ghcr.io/owner/app. Tag do yêu cầu deploy quyết định.'
        ]
      },
      {
        id: 'services-port',
        title: 'port và public',
        list: [
          'port: 1–65535, nơi app lắng nghe trong container.',
          'App phải nghe 0.0.0.0, không phải 127.0.0.1.',
          'Đúng một service có public: true; service đó cần port.'
        ]
      },
      {
        id: 'health',
        title: 'health',
        list: [
          'Có health.path: dpanel chờ mã 2xx hoặc 3xx.',
          'Không có: chỉ cần cổng trả về bất kỳ phản hồi HTTP nào.'
        ]
      },
      {
        id: 'services-command',
        title: 'command',
        list: ['Ghi đè CMD của image, vd ["/app/bin/worker"]. Không qua shell trừ khi tự gọi sh -c.']
      },
      {
        id: 'services-env',
        title: 'env',
        list: [
          'Danh sách tên env group, vd [api]. Giá trị đặt trên trang site, không nằm trong git.',
          'Nhóm chưa có thì được tạo rỗng và báo trên trang site.'
        ]
      },
      {
        id: 'services-resources',
        title: 'resources',
        list: [
          'Giới hạn từng service phải nằm trong giới hạn của site (Resources trên trang site).',
          'Service không khai báo thì chia đều phần còn lại.'
        ]
      },
      {
        id: 'services-volumes',
        title: 'volumes',
        list: [
          'Dữ liệu giữ qua các lần deploy. Chỉ có tên và đường dẫn trong container.',
          'Đích phải là đường dẫn tuyệt đối; không phải /, /proc, /sys, /dev. Tối đa 5.'
        ],
        code: [{ lang: 'yaml', code: 'volumes:\n  uploads: /app/uploads' }]
      },
      {
        id: 'services-networks',
        title: 'networks',
        list: [
          'Chỉ nhận dpanel-api: cho service gọi http://dpanel:3000/api/internal/...',
          'Chỉ có tác dụng sau khi admin bật Internal API cho site.'
        ]
      },
      {
        id: 'static',
        title: 'static (runtime static)',
        table: {
          head: ['Trường', 'Mặc định', 'Ý nghĩa'],
          rows: [
            ['build', '—', 'Lệnh shell, chạy trong node:22-alpine'],
            ['output', '.', 'Thư mục cần phục vụ, nằm trong repo'],
            ['spa', 'false', 'URL không khớp file trả index.html']
          ]
        },
        code: [CODE_STATIC_SPA]
      },
      {
        id: 'hooks',
        title: 'hooks',
        table: {
          head: ['Hook', 'Chạy khi', 'Lỗi thì'],
          rows: [
            ['preSwitch', 'Release mới đã khỏe, trước khi chuyển traffic', 'Hủy deploy, giữ release cũ'],
            ['postDeploy', 'Sau khi chuyển traffic', 'Chỉ cảnh báo']
          ]
        },
        list: [
          'Mỗi hook: { service, run: [mảng], timeout } (mặc định 120 giây, tối đa 900).',
          'Chạy bằng docker exec trong release mới.'
        ]
      },
      {
        id: 'workers',
        title: 'Worker',
        list: [
          'Worker là service không public và không port. Chạy liên tục.',
          'Được deploy cùng các service khác trong release.'
        ]
      },
      {
        id: 'cron',
        title: 'cron',
        list: [
          'Tối đa 10 job. Lịch: 5 trường, giờ UTC, ngắn nhất mỗi phút.',
          'Chạy trong release đang active của service đã chọn. Lần trước chưa xong thì bỏ lượt.',
          'Log: trang site → Logs → Cron.'
        ],
        code: [CODE_CRON_WORKER]
      }
    ]
  },
  deploy: {
    intro: [
      'Áp dụng cho mọi runtime. Bản đang chạy không bị đụng tới cho tới khi bản mới khỏe.',
      'Mỗi site một thao tác tại một thời điểm; mỗi lúc một build trên VPS.'
    ],
    sections: [
      {
        id: 'steps',
        title: 'Deploy làm gì',
        open: true,
        list: [
          'Kéo nhánh đã chọn (Image: bỏ qua).',
          'Đọc và kiểm tra dpanel.yml. Có lỗi thì dừng.',
          'Build image (tối đa 20 phút) hoặc pull tag image.',
          'Chạy release mới cạnh release đang chạy.',
          'Health check, rồi hook preSwitch.',
          'Chuyển nginx sang release mới, rồi dừng release cũ.',
          'Chạy postDeploy và giữ 3 release gần nhất để rollback.'
        ]
      },
      {
        id: 'deploy-key',
        title: 'Repo private (deploy key)',
        list: [
          'dpanel không bao giờ hỏi GitHub token. Repo public được tải qua HTTPS, không cần gì thêm.',
          'Với repo private, dpanel tạo cho mỗi site một SSH key chỉ đọc. Ở trang Create website, dán URL repo rồi bấm Get deploy key; thêm key vào GitHub xong thì Detect runtime đọc được repo. Về sau: trang site → Integrations → Deploy key.',
          'GitHub repo → Settings → Deploy keys → Add deploy key → dán key, để tắt "Allow write access" → Deploy.',
          'Mỗi site một key. GitHub không cho dùng cùng một deploy key cho hai repo.',
          'Regenerate key thay key cũ: thêm key mới vào GitHub và xóa key cũ ở đó.',
          '"Permission denied (publickey)": key chưa được thêm vào GitHub, hoặc đã thêm nhầm repo khác.',
          'Delete forever xóa key trên server ngay. Gỡ cả key trên GitHub (log xóa site có fingerprint của key).'
        ]
      },
      {
        id: 'rollback',
        title: 'Rollback',
        list: [
          'Trang site → Releases → Rollback ở release cũ.',
          'Không build lại, không chạy preSwitch. Dùng đúng plan đã lưu của release đó.',
          'Env groups dùng giá trị hiện tại.'
        ]
      },
      {
        id: 'env',
        title: 'Env groups',
        list: [
          'Biến nằm trên panel, đã mã hóa, không nằm trong git.',
          'Panel chỉ hiện tên biến. "Reveal" hiện một giá trị và được ghi thành sự kiện bảo mật.',
          'Lưu kèm "Apply now" để release đang chạy nhận giá trị mới.',
          'Tên biến: A–Z, 0–9, _; không bắt đầu bằng số. Tối đa 64 KB mỗi nhóm.'
        ]
      },
      {
        id: 'webhook',
        title: 'Webhook GitHub',
        list: [
          'Trang site → Integrations → GitHub webhook → Generate webhook. Secret chỉ hiện một lần.',
          'Repo GitHub → Settings → Webhooks → Add webhook:',
          'Chỉ push vào đúng nhánh của site mới kích hoạt deploy.'
        ],
        code: [CODE_WEBHOOK]
      },
      {
        id: 'ci',
        title: 'Deploy từ CI',
        list: [
          'Tạo key quyền deploy cho site này (trang site → Integrations → Site API key).',
          'Runtime Image: gửi {"tag": "<sha>"}. Runtime khác: tùy chọn {"ref": "<sha>"}.',
          'Yêu cầu đến khi đang deploy được xếp chờ một lần; yêu cầu mới nhất thắng.'
        ],
        code: [CODE_CURL_DEPLOY]
      },
      {
        id: 'site-keys',
        title: 'API key theo site',
        list: [
          'Mỗi API key thuộc một site. Không đụng được site khác.',
          'Quyền: read, read_write (routing), deploy (chỉ API deploy).',
          'App gọi dpanel từ bên trong site cần bật Internal API.'
        ],
        code: [CODE_SITE_KEY_ENV]
      },
      {
        id: 'logs',
        title: 'Log và xử lý lỗi',
        list: [
          'Log deploy: hiện trực tiếp, xem lại ở trang site → Logs → Deploy.',
          'Log container: trang site → Logs → App.',
          '"App must listen on 0.0.0.0:<port>" → sửa cổng trong dpanel.yml hoặc trong app.'
        ]
      }
    ]
  }
}

export default contentVi
