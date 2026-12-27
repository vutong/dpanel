import type { HelpCode, HelpContent } from './types'

// Shared code samples (same in every language — help-menu.md §5).
export const CODE_DOCKER_GO: HelpCode = {
  lang: 'yaml',
  code: `version: 1
runtime: docker
services:
  app:
    build: { dockerfile: Dockerfile }
    port: 8080
    public: true
    health: { path: /healthz }
    env: [app]`
}

export const CODE_COMPOSE_API_WEB: HelpCode = {
  lang: 'yaml',
  code: `version: 1
runtime: compose
services:
  api:
    build: { context: ., dockerfile: apps/api/Dockerfile }
    port: 3000
    public: true                 # the only public entry point
    health: { path: /healthz }
    env: [api]                   # WEB_UPSTREAM_URL=http://web:3001
    networks: [dpanel-api]       # admin must enable "Internal API"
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
      run: ["/app/bin/sync-domains"]`
}

export const CODE_IMAGE_MANIFEST: HelpCode = {
  lang: 'yaml',
  code: `version: 1
runtime: image
services:
  app:
    image: ghcr.io/owner/app
    port: 8080
    public: true
    health: { path: /healthz }
    env: [app]`
}

export const CODE_GITHUB_ACTIONS: HelpCode = {
  lang: 'yaml',
  code: `name: deploy
on:
  push:
    branches: [main]
jobs:
  build:
    runs-on: ubuntu-latest
    permissions: { contents: read, packages: write }
    steps:
      - uses: actions/checkout@v4
      - uses: docker/login-action@v3
        with:
          registry: ghcr.io
          username: \${{ github.actor }}
          password: \${{ secrets.GITHUB_TOKEN }}
      - uses: docker/build-push-action@v6
        with:
          push: true
          tags: ghcr.io/owner/app:\${{ github.sha }}
      - name: Deploy on dpanel
        run: |
          curl -fsS -X POST "https://panel.example.com/api/sites/app.example.com/deploy" \\
            -H "x-dpanel-api-key: \${{ secrets.DPANEL_API_KEY }}" \\
            -H "x-dpanel-api-secret: \${{ secrets.DPANEL_API_SECRET }}" \\
            -H "content-type: application/json" \\
            -d '{"tag":"\${{ github.sha }}"}'`
}

export const CODE_CURL_DEPLOY: HelpCode = {
  lang: 'bash',
  code: `curl -fsS -X POST "https://panel.example.com/api/sites/app.example.com/deploy" \\
  -H "x-dpanel-api-key: $DPANEL_API_KEY" \\
  -H "x-dpanel-api-secret: $DPANEL_API_SECRET" \\
  -H "content-type: application/json" \\
  -d '{"tag":"<commit-sha>"}'`
}

export const CODE_STATIC_SPA: HelpCode = {
  lang: 'yaml',
  code: `version: 1
runtime: static
static:
  build: npm ci && npm run build
  output: dist
  spa: true`
}

export const CODE_STATIC_PLAIN: HelpCode = {
  lang: 'yaml',
  code: `version: 1
runtime: static
static:
  output: .`
}

export const CODE_CRON_WORKER: HelpCode = {
  lang: 'yaml',
  code: `services:
  api:
    build: { dockerfile: Dockerfile }
    port: 8080
    public: true
  worker:                          # no public, no port: runs all the time
    build: { dockerfile: Dockerfile }
    command: ["/app/bin/worker"]
    env: [api]
cron:
  - name: expire-plans
    schedule: "*/5 * * * *"        # UTC
    service: api
    run: ["/app/bin/worker", "expire-plans"]
    timeout: 300`
}

export const CODE_PHP_TREE: HelpCode = {
  lang: 'text',
  code: `# Laravel / Symfony — web root is public/
├── composer.json
├── vendor/            # commit it or upload it — dpanel does not run composer
└── public/
    └── index.php

# WordPress / plain PHP — no public/, web root is the repository root
├── index.php
├── wp-config.php
└── wp-content/`
}

export const CODE_PHP_DB: HelpCode = {
  lang: 'text',
  code: `DB_HOST=mariadb
DB_PORT=3306
# WordPress: define( 'DB_HOST', 'mariadb' );`
}

export const CODE_WEBHOOK: HelpCode = {
  lang: 'text',
  code: `Payload URL:  https://panel.example.com/api/hooks/github/<hookId>
Content type: application/json
Secret:       <secret shown once by dpanel>
Events:       Just the push event`
}

export const CODE_SITE_KEY_ENV: HelpCode = {
  lang: 'bash',
  code: `DPANEL_API_BASE_URL=http://dpanel:3000
DPANEL_API_KEY=dpk_...
DPANEL_API_SECRET=...`
}

const contentEn: HelpContent = {
  chooser: [
    { project: 'Nuxt app (build creates .output/server/index.mjs)', runtime: 'node' },
    { project: 'Laravel, WordPress, plain PHP', runtime: 'php' },
    { project: 'Has a Dockerfile, one service (Go, Python, Rust, Next.js…)', runtime: 'docker' },
    { project: 'Several services in one repo (API + web, worker…)', runtime: 'compose' },
    { project: 'CI already builds an image (GHCR, Docker Hub)', runtime: 'image' },
    { project: 'Only HTML/CSS/JS, or a SPA built to dist/', runtime: 'static' }
  ],
  quickStart: [
    'Create website → enter domain → pick runtime.',
    'Connect GitHub repo (optional for PHP).',
    'Click Deploy, then open the domain.'
  ],
  runtimes: {
    node: {
      id: 'node',
      summary: 'Builds your Nuxt / Nitro app into its own container with the dpanel Node 22 preset.',
      useFor: ['Nuxt 3/4 apps.', 'Any app whose build outputs .output/server/index.mjs.'],
      notFor: [
        'Next.js, Express without Nitro → use Docker.',
        'Several services (API + web, worker) → use Compose.'
      ],
      repoNeeds: [
        'package.json at the repo root.',
        'A build script (npm run build).',
        'The build creates .output/server/index.mjs.',
        'package-lock.json committed (dpanel runs npm ci).'
      ],
      setup: [
        {
          title: 'Create the site',
          text: 'Create website → Runtime Node → paste the GitHub URL. Private repo: click Get deploy key and add it on GitHub (read-only), then Create & deploy.'
        },
        {
          title: 'Add variables',
          text: 'The .env at the repo root is loaded on every deploy. To override it or keep secrets out of git: open the site → Env groups → group app → add your variables.'
        },
        { title: 'Deploy', text: 'Click Deploy and follow the log.' }
      ],
      port: 'dpanel sets HOST=0.0.0.0 and PORT=3000. Do not hard-code another port.',
      env: 'The repo-root .env (loaded on each Deploy, from the release commit) + Website → Env groups → app (wins over .env). Changed .env → Deploy again; changed Env groups → save with "Apply now" (no rebuild).',
      deploy: [
        'Deploy pulls the branch, builds a new image, health-checks it, then switches traffic.',
        'The site stays online while it builds. A failed build keeps the running version.',
        'Older versions are listed under Releases with a Rollback button.'
      ],
      troubleshooting: [
        {
          problem: 'Permission denied (publickey)',
          fix: 'Private repo: add the deploy key on GitHub. See Help → Deploy → Private repository.'
        },
        {
          problem: 'Health check failed',
          fix: 'App must listen on 0.0.0.0:3000. Read HOST and PORT from env.'
        },
        {
          problem: '"missing .output/server/index.mjs"',
          fix: 'The build is not Nuxt/Nitro, or the build script is wrong. Use Docker for other frameworks.'
        },
        { problem: 'npm ci fails', fix: 'Commit package-lock.json; check Node 22 compatibility.' },
        { problem: 'Build runs out of memory', fix: 'Add swap on the VPS, or build on CI and use Image.' },
        {
          problem: 'Variable is empty during build',
          fix: 'Env groups are runtime only (the repo .env is there at build time too unless .dockerignore drops it). Read the value at runtime (runtimeConfig), not at build time.'
        }
      ]
    },
    php: {
      id: 'php',
      summary: 'Serves PHP files with a PHP-FPM 8.3 container dedicated to this site.',
      useFor: ['Laravel, WordPress, plain PHP.'],
      notFor: ['Apps that need a long-running PHP process (Swoole, RoadRunner) → use Docker.'],
      repoNeeds: [
        'index.php at the root (WordPress, plain PHP) or in public/ (Laravel). No need to move code: with public/ nginx serves public/, without it nginx serves the repository root — chosen at each Deploy.',
        'Web root = repository root: dotfiles (.env, .git), vendor/, node_modules/, composer.json/lock and package.json are blocked by nginx.',
        'Composer packages: commit vendor/ or upload it.'
      ],
      setup: [
        { title: 'Create the site', text: 'Create website → Runtime PHP → optional GitHub URL.' },
        { title: 'Add files', text: 'Upload with File manager, or click Deploy to pull from GitHub.', code: CODE_PHP_TREE },
        {
          title: 'Database (optional)',
          text: 'Site page → Integrations → Database access → On. Then MariaDB → Create database and link it to this website.',
          code: CODE_PHP_DB
        }
      ],
      port: 'None. nginx talks to the site PHP-FPM container.',
      env: "Your app's own config file inside the site folder (.env for Laravel, wp-config.php for WordPress).",
      deploy: [
        'Deploy pulls the latest commit from GitHub and restarts PHP.',
        'No build step: dpanel does not run composer install or npm run build for PHP sites.',
        'Files you upload with File manager are live immediately.'
      ],
      troubleshooting: [
        {
          problem: 'Permission denied (publickey)',
          fix: 'Private repo: add the deploy key on GitHub. See Help → Deploy → Private repository.'
        },
        {
          problem: '404 on every page',
          fix: 'Check the "Document root" line in the deploy log. A stray public/ folder (without index.php) next to index.php at the root: remove it, then Deploy again.'
        },
        { problem: '403 / cannot write uploads', fix: 'Use Fix permissions on the site page.' },
        {
          problem: 'Database connection refused',
          fix: 'Turn on Database access. Host mariadb, port 3306, user created for this site.'
        },
        { problem: '502 Bad Gateway', fix: 'The PHP container is not running. Click Deploy again.' },
        { problem: 'Class not found (Composer)', fix: 'vendor/ is missing. Commit or upload it.' }
      ]
    },
    docker: {
      id: 'docker',
      summary: 'Builds your Dockerfile and runs one container. Any language.',
      useFor: ['Go, Python, Rust, Java.', 'Next.js (standalone output), Express.'],
      notFor: [
        'Several services → use Compose.',
        'Small VPS that cannot build → build on CI and use Image.'
      ],
      repoNeeds: [
        'A Dockerfile.',
        'dpanel.yml at the repo root (without it dpanel suggests settings on Create).',
        'The app listens on 0.0.0.0:<port>.'
      ],
      setup: [
        { title: 'Add dpanel.yml', text: 'Minimal example for a Go API:', code: CODE_DOCKER_GO },
        { title: 'Add variables', text: 'Site page → Env groups → add the groups listed in env: [...].' },
        { title: 'Deploy', text: 'Click Deploy. Fix any dpanel.yml errors shown, then Deploy again.' }
      ],
      port: 'The port in dpanel.yml (services.<name>.port), on 0.0.0.0 inside the container.',
      env: 'The repo-root .env (loaded on each Deploy) + Env groups on the site page (win over .env). Build args are not secret: they end up in the image.',
      deploy: [
        'Deploy builds a new image and starts it next to the running one.',
        'Traffic switches only after the health check passes.',
        'Rollback re-runs an older image without rebuilding.'
      ],
      troubleshooting: [
        {
          problem: 'Permission denied (publickey)',
          fix: 'Private repo: add the deploy key on GitHub. See Help → Deploy → Private repository.'
        },
        {
          problem: 'Health check failed',
          fix: 'Wrong port, app listens on 127.0.0.1, or health.path returns an error.'
        },
        { problem: 'dpanel.yml errors', fix: 'Each error links to the field in the dpanel.yml reference.' },
        { problem: 'Build out of memory', fix: 'Use the Image runtime and build on CI.' },
        { problem: 'Build timed out (20 min)', fix: 'Cache dependencies in the Dockerfile, or build on CI.' }
      ]
    },
    compose: {
      id: 'compose',
      summary: 'Several services from one repo; one is public, the others are internal.',
      useFor: ['API + web front end, background workers, internal services.'],
      notFor: [
        'One service only → use Docker.'
      ],
      repoNeeds: [
        'One Dockerfile per service (or one with build.target stages).',
        'dpanel.yml with runtime: compose and up to 6 services. Your own docker-compose.yml is never run.',
        'Exactly one service with public: true.'
      ],
      setup: [
        { title: 'Example: API + web', text: 'Services call each other by name: http://api:3000.', code: CODE_COMPOSE_API_WEB },
        { title: 'Env groups', text: 'Create one group per service (api, web) on the site page.' },
        {
          title: 'Calling dpanel',
          text: 'Site page → Integrations: turn on Internal API and create a site key. See Help → Deploy → Site API keys.'
        },
        { title: 'Deploy', text: 'Click Deploy. All services start before traffic switches.' }
      ],
      port: 'Each service listens on its own port on 0.0.0.0. Only the public one gets traffic.',
      env: 'Services with build get the repo-root .env; add one or more env groups per service (env: [api]), groups win over .env. Build args must not contain secrets.',
      deploy: [
        'All services of a release are built, started and checked together.',
        'preSwitch hook (e.g. migrations) runs before traffic switches; failure keeps the old release.',
        'postDeploy hook runs after the switch; failure is only a warning.'
      ],
      troubleshooting: [
        {
          problem: 'Permission denied (publickey)',
          fix: 'Private repo: add the deploy key on GitHub. See Help → Deploy → Private repository.'
        },
        { problem: '"exactly one public service"', fix: 'Set public: true on one service only.' },
        { problem: 'web cannot reach api', fix: 'Use the service name and its port: http://api:3000.' },
        { problem: 'Cannot reach MariaDB', fix: 'Admin turns on Database access; host is mariadb.' },
        { problem: 'Cannot reach dpanel API', fix: 'Add networks: [dpanel-api] and ask admin to enable Internal API.' },
        { problem: 'Need Redis', fix: 'Declare your own redis service with a volume.' }
      ]
    },
    image: {
      id: 'image',
      summary: 'Runs an image your CI already built. Nothing is built on the server.',
      useFor: ['Small VPS that cannot build.', 'Teams that already push images to GHCR or Docker Hub.'],
      notFor: ['No CI yet → use Docker and build on the VPS.'],
      repoNeeds: [
        'dpanel.yml with runtime: image and services.<name>.image (no tag).',
        'CI that pushes <image>:<tag> and calls the deploy API.'
      ],
      setup: [
        { title: 'dpanel.yml', code: CODE_IMAGE_MANIFEST },
        {
          title: 'CI key',
          text: 'Site page → Integrations → Site API key → permission Deploy. Save key and secret as CI secrets.'
        },
        { title: 'GitHub Actions', text: 'Build, push to GHCR, then call dpanel:', code: CODE_GITHUB_ACTIONS },
        {
          title: 'Private image',
          text: 'Site page → Integrations → Private registry → server (ghcr.io), user, token with read:packages.'
        }
      ],
      port: 'The port in dpanel.yml, on 0.0.0.0 inside the container.',
      env: 'Env groups on the site page, same as Docker.',
      deploy: [
        'CI sends {"tag": "<sha>"}; dpanel pulls that tag and switches after the health check.',
        'Deploy button on the panel: enter a tag, or leave empty to reuse the last one.',
        'Tags allowed: letters, digits, _ . - (max 128).'
      ],
      troubleshooting: [
        { problem: 'pull access denied', fix: 'Add a registry token on the site page, or make the image public.' },
        { problem: '401 / 403 from deploy API', fix: 'Use a key with permission deploy created for this site.' },
        { problem: 'Health check failed', fix: 'Wrong port, or the app listens on 127.0.0.1.' }
      ]
    },
    static: {
      id: 'static',
      summary: 'nginx serves your files directly. No container.',
      useFor: ['Plain HTML/CSS/JS.', 'SPAs (Vite, Vue, React) built to a folder.', 'Documentation sites.'],
      notFor: ['Anything that needs a server process → use Node or Docker.'],
      repoNeeds: [
        'dpanel.yml with runtime: static.',
        'static.output: the folder to serve (default: repo root).',
        'Optional static.build command, run in a node:22-alpine container.'
      ],
      setup: [
        { title: 'Vite SPA', code: CODE_STATIC_SPA },
        { title: 'Plain HTML', code: CODE_STATIC_PLAIN },
        { title: 'Deploy', text: 'Click Deploy. Each deploy is a new release folder; switching is instant.' }
      ],
      port: 'None. nginx serves the output folder.',
      env: 'No runtime env. Build-time values must be in the repo (they end up in public files).',
      deploy: [
        'spa: true sends unknown URLs to index.html (client-side routing).',
        'Rollback switches back to an older release folder.'
      ],
      troubleshooting: [
        {
          problem: 'Permission denied (publickey)',
          fix: 'Private repo: add the deploy key on GitHub. See Help → Deploy → Private repository.'
        },
        { problem: '404 on page refresh', fix: 'Set spa: true for client-side routing.' },
        { problem: 'Blank page / wrong folder', fix: 'Check static.output (e.g. dist).' },
        { problem: 'Build fails', fix: 'Commit the lock file; the build runs with Node 22.' }
      ]
    }
  },
  manifest: {
    intro: [
      'dpanel.yml lives at the root of your repo. dpanel reads it on every deploy.',
      'Unknown keys are errors. Fix the file, commit, then Deploy again.',
      'Node and PHP sites do not need this file.'
    ],
    sections: [
      {
        id: 'structure',
        title: 'Structure',
        open: true,
        table: {
          head: ['Key', 'Value'],
          rows: [
            ['version', '1 (required)'],
            ['runtime', 'docker | compose | image | static'],
            ['services', 'Required for docker, compose, image'],
            ['static', 'Only for runtime static'],
            ['hooks', 'Optional: preSwitch, postDeploy'],
            ['cron', 'Optional: scheduled jobs (max 10)']
          ]
        },
        list: ['File size: max 64 KB.', 'docker and image: exactly 1 service. compose: up to 6.']
      },
      {
        id: 'services',
        title: 'services.<name>',
        open: true,
        list: [
          'Name: lowercase letters, digits, dashes; starts with a letter; max 31 chars.',
          'Each service becomes one container per release.'
        ],
        table: {
          head: ['Field', 'Default', 'Meaning'],
          rows: [
            ['build.context', '.', 'Build folder, inside the repo'],
            ['build.dockerfile', 'Dockerfile', 'Path from repo root, inside the repo'],
            ['build.target', '—', 'Multi-stage target'],
            ['build.args', '—', 'Plain values (not secret)'],
            ['image', '—', 'Runtime image only: registry/owner/name, no tag'],
            ['port', '—', 'Port inside the container; required when public'],
            ['public', 'false', 'nginx sends traffic here; exactly one'],
            ['health.path', '—', 'Must answer 2xx/3xx; otherwise any HTTP answer'],
            ['health.timeout', '60', 'Seconds, 5–600'],
            ['command', 'image CMD', 'Array of strings'],
            ['env', '[]', 'Env group names'],
            ['resources.memory', 'share of site', 'e.g. 256m, 1g'],
            ['resources.cpus', 'share of site', 'e.g. 0.5'],
            ['volumes', '—', 'name: /path/in/container (max 5)'],
            ['networks', '[]', 'Only dpanel-api']
          ]
        }
      },
      {
        id: 'services-build',
        title: 'build',
        list: [
          'context and dockerfile must be inside the repo.',
          'build.args end up in the image. Never put secrets there.'
        ]
      },
      {
        id: 'services-image',
        title: 'image',
        list: [
          'Only with runtime: image, instead of build.',
          'Format registry/owner/name, e.g. ghcr.io/owner/app. The tag comes from the deploy request.'
        ]
      },
      {
        id: 'services-port',
        title: 'port and public',
        list: [
          'port: 1–65535, where the app listens inside the container.',
          'The app must listen on 0.0.0.0, not 127.0.0.1.',
          'Exactly one service has public: true; it needs a port.'
        ]
      },
      {
        id: 'health',
        title: 'health',
        list: [
          'With health.path: dpanel expects 2xx or 3xx.',
          'Without it: any HTTP answer on the port is enough.'
        ]
      },
      {
        id: 'services-command',
        title: 'command',
        list: ['Overrides the image CMD, e.g. ["/app/bin/worker"]. No shell unless you call sh -c.']
      },
      {
        id: 'services-env',
        title: 'env',
        list: [
          'List of env group names, e.g. [api]. Values are set on the site page, not in git.',
          'Missing groups are created empty and shown on the site page.'
        ]
      },
      {
        id: 'services-resources',
        title: 'resources',
        list: [
          'Per-service limits must fit inside the site limits (Resources on the site page).',
          'Services without resources share the rest equally.'
        ]
      },
      {
        id: 'services-volumes',
        title: 'volumes',
        list: [
          'Data kept across deploys. Only a name and a path in the container.',
          'Target must be absolute; not /, /proc, /sys, /dev. Max 5.'
        ],
        code: [{ lang: 'yaml', code: 'volumes:\n  uploads: /app/uploads' }]
      },
      {
        id: 'services-networks',
        title: 'networks',
        list: [
          'Only dpanel-api: lets the service call http://dpanel:3000/api/internal/...',
          'Works only after the admin enables Internal API for the site.'
        ]
      },
      {
        id: 'static',
        title: 'static (runtime static)',
        table: {
          head: ['Field', 'Default', 'Meaning'],
          rows: [
            ['build', '—', 'Shell command, run in node:22-alpine'],
            ['output', '.', 'Folder to serve, inside the repo'],
            ['spa', 'false', 'Unknown URLs return index.html']
          ]
        },
        code: [CODE_STATIC_SPA]
      },
      {
        id: 'hooks',
        title: 'hooks',
        table: {
          head: ['Hook', 'Runs', 'On failure'],
          rows: [
            ['preSwitch', 'New release healthy, before traffic switches', 'Deploy cancelled, old release kept'],
            ['postDeploy', 'After traffic switches', 'Warning only']
          ]
        },
        list: [
          'Each hook: { service, run: [array], timeout } (default 120 s, max 900).',
          'Runs with docker exec in the new release.'
        ]
      },
      {
        id: 'workers',
        title: 'Workers',
        list: [
          'A worker is a service without public and without port. It runs all the time.',
          'It is deployed with the rest of the release.'
        ]
      },
      {
        id: 'cron',
        title: 'cron',
        list: [
          'Max 10 jobs. Schedule: 5 fields, UTC, shortest every minute.',
          'Runs in the active release of the given service. Skipped while the previous run is still going.',
          'Logs: site page → Logs → Cron.'
        ],
        code: [CODE_CRON_WORKER]
      }
    ]
  },
  deploy: {
    intro: [
      'Applies to every runtime. The running version is never touched until the new one is healthy.',
      'One operation per site at a time; one build at a time on the VPS.'
    ],
    sections: [
      {
        id: 'steps',
        title: 'What Deploy does',
        open: true,
        list: [
          'Pulls the selected branch (Image: skipped).',
          'Reads and checks dpanel.yml. Errors stop the deploy.',
          'Builds images (max 20 min) or pulls the image tag.',
          'Starts the new release next to the running one.',
          'Health check, then preSwitch hook.',
          'Switches nginx to the new release, then stops the old one.',
          'Runs postDeploy and keeps the last 3 releases for rollback.'
        ]
      },
      {
        id: 'deploy-key',
        title: 'Private repository (deploy key)',
        list: [
          'dpanel never asks for a GitHub token. Public repositories are fetched over HTTPS without one.',
          'For a private repository dpanel makes a read-only SSH key for each site. On Create website, paste the repository URL and click Get deploy key; Detect runtime works once the key is on GitHub. Later: site page → Integrations → Deploy key.',
          'GitHub repo → Settings → Deploy keys → Add deploy key → paste the key, leave "Allow write access" off → Deploy.',
          'One key per site. GitHub does not allow the same deploy key on two repositories.',
          'Regenerate key replaces it: add the new key on GitHub and delete the old one there.',
          '"Permission denied (publickey)": the key is not on GitHub yet, or it was added to another repository.',
          'Delete forever removes the key from the server at once. Remove it on GitHub too (the delete log shows its fingerprint).'
        ]
      },
      {
        id: 'rollback',
        title: 'Rollback',
        list: [
          'Site page → Releases → Rollback on an older release.',
          'No rebuild, no preSwitch. The saved plan of that release is used.',
          'Env groups use their current values.'
        ]
      },
      {
        id: 'env',
        title: 'Env groups',
        list: [
          'Variables live on the panel, encrypted, never in git.',
          'The panel shows names only. "Reveal" shows one value and is logged as a security event.',
          'Save with "Apply now" to restart the running release on the new values.',
          'Names: A–Z, 0–9, _; must not start with a digit. Max 64 KB per group.'
        ]
      },
      {
        id: 'webhook',
        title: 'GitHub webhook',
        list: [
          'Site page → Integrations → GitHub webhook → Generate webhook. The secret is shown once.',
          'GitHub repo → Settings → Webhooks → Add webhook:',
          'Only pushes to the site branch trigger a deploy.'
        ],
        code: [CODE_WEBHOOK]
      },
      {
        id: 'ci',
        title: 'Deploy from CI',
        list: [
          'Create a key with permission deploy for this site (site page → Integrations → Site API key).',
          'Image runtime: send {"tag": "<sha>"}. Other runtimes: optional {"ref": "<sha>"}.',
          'A request during a deploy is queued once; the latest one wins.'
        ],
        code: [CODE_CURL_DEPLOY]
      },
      {
        id: 'site-keys',
        title: 'Site API keys',
        list: [
          'Every API key belongs to one site. It cannot touch other sites.',
          'Permissions: read, read_write (routing), deploy (deploy API only).',
          'Apps calling dpanel from inside the site need Internal API enabled.'
        ],
        code: [CODE_SITE_KEY_ENV]
      },
      {
        id: 'logs',
        title: 'Logs and troubleshooting',
        list: [
          'Deploy log: shown live, and later on the site page → Logs → Deploy.',
          'Container logs: site page → Logs → App.',
          '"App must listen on 0.0.0.0:<port>" → fix the port in dpanel.yml or the app.'
        ]
      }
    ]
  }
}

export default contentEn
