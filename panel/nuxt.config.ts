export default defineNuxtConfig({
  compatibilityDate: '2025-05-25',
  devtools: { enabled: false },
  css: ['~/assets/css/main.css'],
  modules: ['@nuxtjs/i18n'],
  // Help menu only for now (docs/runtimes/help-menu.md §3). Files: i18n/locales/*.json
  i18n: {
    strategy: 'no_prefix',
    defaultLocale: 'en',
    langDir: 'locales',
    locales: [
      { code: 'en', language: 'en-US', name: 'English', file: 'en.json' },
      { code: 'vi', language: 'vi-VN', name: 'Tiếng Việt', file: 'vi.json' }
    ],
    detectBrowserLanguage: {
      useCookie: true,
      cookieKey: 'dpanel_locale',
      alwaysRedirect: false,
      fallbackLocale: 'en'
    }
  },
  ssr: true,
  runtimeConfig: {
    stackRoot: process.env.STACK_ROOT || '/opt/stack',
    // No sessionSecret here: runtimeConfig is fixed at build time and the panel is built without
    // .env. The secret is read from the container environment at runtime (server/utils/session.ts).
    public: {
      panelDomain: process.env.PANEL_DOMAIN || 'panel.local'
    }
  },
  nitro: {
    experimental: {
      wasm: false
    },
    // Upload FM is 64 MB (nginx client_max_body_size). Other panel APIs are tiny JSON.
    // Nitro has no per-route body limit; handler still 413s over 64 MB.
    bodySizeLimit: 65 * 1024 * 1024
  },
  routeRules: {
    '/login': { ssr: false }
  },
  app: {
    head: {
      title: 'dpanel',
      meta: [{ name: 'viewport', content: 'width=device-width, initial-scale=1' }],
      script: [
        {
          innerHTML:
            "(function(){try{var t=localStorage.getItem('dpanel-theme');document.documentElement.setAttribute('data-theme',t==='light'?'light':'dark')}catch(e){document.documentElement.setAttribute('data-theme','dark')}})();",
          tagPosition: 'head',
          key: 'dpanel-theme-init'
        }
      ]
    }
  }
})
