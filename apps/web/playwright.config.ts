import { defineConfig, devices } from '@playwright/test';

const PORT = 3100;

export default defineConfig({
  testDir: './e2e',
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  // Locally only failures and the summary: a line per test is noise in a long run.
  reporter: process.env.CI ? 'github' : 'dot',
  use: {
    baseURL: `http://localhost:${PORT}`,
    trace: 'retain-on-failure',
    // Every test starts with the statistics declined, so the consent window never covers what
    // a test clicks. The analytics tests clear it (test.use({ storageState: EMPTY })).
    // No service worker: it would keep pages between requests. The offline test allows it.
    storageState: 'e2e/storage-state.json',
    serviceWorkers: 'block',
    // The words the tests speak stay silent.
    launchOptions: { args: ['--mute-audio'] },
  },
  projects: [
    {
      name: 'mobile',
      // The phone runs only what depends on the screen: layout and touch. The logic (quiz,
      // sentences, settings, profile, analytics, offline) does not care about the width.
      testMatch: /(shell|smoke|review|league|decks|install|tour|onboarding)\.spec\.ts/,
      use: { ...devices['Pixel 7'], viewport: { width: 390, height: 844 } },
    },
    {
      name: 'desktop',
      testIgnore: /(screenshots|showcase|metrics)\.spec\.ts/,
      use: { ...devices['Desktop Chrome'], viewport: { width: 1280, height: 800 } },
    },
    // Other engines (plan 6.11): only the quick look at every page and the shell, where Safari and
    // Firefox differ most (layout, CSS, storage). Off by default so a local run needs only
    // Chromium; CI and `pnpm e2e:browsers` turn them on.
    ...(process.env.CI || process.env.E2E_BROWSERS
      ? [
          {
            name: 'webkit',
            testMatch: /smoke\.spec\.ts/,
            use: { ...devices['Desktop Safari'], viewport: { width: 1280, height: 800 } },
          },
          {
            name: 'webkit-phone',
            testMatch: /smoke\.spec\.ts/,
            use: { ...devices['iPhone 14'] },
          },
          {
            name: 'firefox',
            testMatch: /smoke\.spec\.ts/,
            use: { ...devices['Desktop Firefox'], viewport: { width: 1280, height: 800 } },
          },
        ]
      : []),
    {
      // Run explicitly: pnpm metrics (traffic, requests and content size on a phone; plan 4.2)
      name: 'metrics',
      testMatch: /metrics\.spec\.ts/,
      workers: 1,
      use: { ...devices['Pixel 7'], viewport: { width: 390, height: 844 } },
    },
    {
      // Run explicitly: pnpm showcase (one test at a time: the last one writes the list)
      name: 'showcase',
      testMatch: /showcase\.spec\.ts/,
      fullyParallel: false,
      workers: 1,
      use: { ...devices['Desktop Chrome'] },
    },
    {
      // Run explicitly: pnpm e2e --project screenshots
      name: 'screenshots',
      testMatch: /screenshots\.spec\.ts/,
      use: { ...devices['Desktop Chrome'] },
    },
  ],
  webServer: {
    command: `pnpm build && pnpm start -p ${PORT}`,
    url: `http://localhost:${PORT}/uk`,
    reuseExistingServer: !process.env.CI,
    timeout: 300_000,
    env: {
      NEXT_PUBLIC_ENABLE_DEV_UI: '1',
      // The developer code of the test server (the developer mode test enters it).
      DEVELOPER_CODE: 'test-code',
      // The words are spoken at zero volume: the system voice ignores --mute-audio.
      NEXT_PUBLIC_SILENT_SPEECH: '1',
      // Localhost never sends analytics, except in this test build (to check the sending).
      NEXT_PUBLIC_ANALYTICS_ON_LOCALHOST: '1',
      // Tests never write to the real spreadsheets or the chat: a beacon of a closing page slips
      // past page.route, so the test server simply has no place to send anything.
      DATABASE_URL: '',
      // Signing in is offered but never reaches Google: the tests answer its requests themselves.
      GOOGLE_CLIENT_ID: 'test-client',
      GOOGLE_CLIENT_SECRET: 'test-secret',
      NEXTAUTH_SECRET: 'test-secret',
      NEXTAUTH_URL: `http://localhost:${PORT}`,
      GOOGLE_SPREADSHEET_ANALYTICS_ID: '',
      GOOGLE_SPREADSHEET_POLLS_ID: '',
      TELEGRAM_BOT_TOKEN: '',
      TELEGRAM_CHAT_ID: '',
    },
  },
});
