import { defineConfig, devices } from '@playwright/test';

// On Linux without a UTF-8 locale Chrome cannot write a Chinese file name and calls the download “download”.
const { LC_ALL, LC_CTYPE, LANG } = process.env;
const env = process.platform === 'linux' && !/utf-?8/i.test(LC_ALL || LC_CTYPE || LANG || '')
  ? { ...process.env, LC_ALL: 'C.UTF-8' }
  : process.env;

export default defineConfig({
  testDir: './tests',
  fullyParallel: true,
  // With every worker starting at once a busy machine sometimes needs longer than the default 5 s.
  expect: { timeout: 15_000 },
  use: { baseURL: 'http://127.0.0.1:4175', trace: 'retain-on-failure', launchOptions: { env } },
  projects: [
    {
      name: 'desktop',
      use: {
        ...devices['Desktop Chrome'],
        channel: 'chrome',
        viewport: { width: 1440, height: 1000 },
      },
    },
    {
      name: 'mobile',
      use: {
        ...devices['Pixel 7'],
        channel: 'chrome',
        viewport: { width: 390, height: 844 },
        reducedMotion: 'reduce',
      },
    },
  ],
  // The tests open the built site, as visitors get it. On the dev server about one page in a thousand
  // stayed blank for good: Vite's client lost its socket while the page was loading and tried to reload it.
  // A server that is already running could show an older build, so it is not used.
  webServer: {
    command: 'npm run build && npm run preview -- --port 4175 --strictPort',
    url: 'http://127.0.0.1:4175',
    timeout: 120_000,
    reuseExistingServer: false,
  },
});
