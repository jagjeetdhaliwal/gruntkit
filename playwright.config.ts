// Browser tests for the website: `npm run test:browser`.
// Builds the site, serves it with `vite preview`, and runs test/browser/ in
// Chromium, Firefox and WebKit, plus two touch-screen phones (touch and phone layout). The pre-built
// pages are checked once, from the files on disk, by the "static" project.
import { defineConfig, devices } from '@playwright/test';

const PORT = Number(process.env.PW_PORT ?? 4319);
// Test browsers make no sound: tones, chimes and alarms play into a muted output. The audio tests
// record what reaches the AudioContext (test/browser/audio-tap.ts), which muting the output leaves alone.
const MUTE_CHROMIUM = ['--mute-audio'];
const MUTE_FIREFOX = { 'media.volume_scale': '0.0' };
const DESKTOP = ['selftest', 'apps', 'audio', 'music', 'recorders', 'pages', 'site', 'documents', 'wasm-libraries', 'language', 'vision-ai', 'offline'].map((name) => `${name}.spec.ts`);

export default defineConfig({
  testDir: 'test/browser',
  timeout: 60_000,
  expect: { timeout: 10_000 },
  fullyParallel: true,
  // PW_WORKERS caps parallel browsers (e.g. PW_WORKERS=2 on a laptop that is busy with other work).
  workers: process.env.PW_WORKERS ? Number(process.env.PW_WORKERS) : undefined,
  forbidOnly: Boolean(process.env.CI),
  retries: 0,
  reporter: [['list'], ['./test/browser/skip-reporter.ts']],
  use: {
    baseURL: `http://localhost:${PORT}`,
    trace: 'retain-on-failure',
    // The site registers a service worker that answers its requests from kept copies (web/src/offline-sw.ts). The
    // tests are of the site as the network serves it, and Playwright's page.route does not see a service worker's
    // requests, so it is blocked everywhere but in offline.spec.ts, which tests the worker itself.
    serviceWorkers: 'block',
  },
  webServer: {
    // PW_NO_BUILD=1 serves the existing web/dist instead of rebuilding it (run `npm run build:web` once first).
    command: `${process.env.PW_NO_BUILD ? '' : 'npm run build:web && '}npx vite preview web --port ${PORT} --strictPort --bypass-lock`,
    // A site built for the tests runs every example itself: it never reads the cache of example runs that an
    // earlier build left under .cache/ (scripts/page-cache.ts).
    env: { GRUNTKIT_EXAMPLE_CACHE: '0' },
    url: `http://localhost:${PORT}/agents`,
    timeout: 180_000,
    reuseExistingServer: false,
    stdout: 'ignore',
    stderr: 'pipe',
  },
  projects: [
    { name: 'static', testMatch: 'static.spec.ts' },
    {
      name: 'chromium',
      // parity.spec.ts compares each page as built with the page as drawn: what a page says does not depend on
      // the engine that draws it, so one engine reads it.
      testMatch: [...DESKTOP, 'parity.spec.ts'],
      use: {
        ...devices['Desktop Chrome'],
        permissions: ['camera', 'microphone'],
        launchOptions: {
          args: [
            ...MUTE_CHROMIUM,
            '--use-fake-device-for-media-stream',
            '--use-fake-ui-for-media-stream',
            // getDisplayMedia picks the whole screen by itself (headless Chromium offers one fake screen).
            '--auto-select-desktop-capture-source=Entire screen',
            '--auto-accept-this-tab-capture',
          ],
        },
      },
    },
    {
      name: 'firefox',
      testMatch: DESKTOP,
      use: {
        ...devices['Desktop Firefox'],
        launchOptions: {
          firefoxUserPrefs: {
            'media.navigator.streams.fake': true,
            'media.navigator.permission.disabled': true,
            'media.autoplay.default': 0,
            ...MUTE_FIREFOX,
          },
        },
      },
    },
    { name: 'webkit', testMatch: DESKTOP.filter((file) => file !== 'recorders.spec.ts'), use: { ...devices['Desktop Safari'], permissions: ['camera', 'microphone'] } },
    // WebKit's fake microphone and camera deliver no frames when several WebKit
    // pages capture at once (a 5-byte take in most parallel runs, none when run
    // one at a time), so its recorder tests run one at a time.
    { name: 'webkit-capture', testMatch: 'recorders.spec.ts', workers: 1, use: { ...devices['Desktop Safari'], permissions: ['camera', 'microphone'] } },
    { name: 'iphone', testMatch: ['touch.spec.ts', 'phone.spec.ts'], use: { ...devices['iPhone 15'] } },
    { name: 'android', testMatch: ['touch.spec.ts', 'phone.spec.ts'], use: { ...devices['Pixel 7'] } },
    // The media page test compiles ffmpeg.wasm while it runs; started beside the recorder tests it starves
    // WebKit's fake microphone, so it waits until the desktop projects are done.
    ...(['chromium', 'firefox', 'webkit'] as const).map((engine) => ({
      name: `media-${engine}`, testMatch: 'media.spec.ts', dependencies: ['chromium', 'firefox', 'webkit'],
      use: {
        ...devices[engine === 'chromium' ? 'Desktop Chrome' : engine === 'firefox' ? 'Desktop Firefox' : 'Desktop Safari'],
        ...(engine === 'chromium' ? { launchOptions: { args: MUTE_CHROMIUM } } : engine === 'firefox' ? { launchOptions: { firefoxUserPrefs: MUTE_FIREFOX } } : {}),
      },
    })),
  ],
});
