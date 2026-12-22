import { defineConfig, devices } from '@playwright/test';

// On Linux without a UTF-8 locale Chrome cannot write a Chinese file name and calls the download “download”.
const { LC_ALL, LC_CTYPE, LANG } = process.env;
const env = process.platform === 'linux' && !/utf-?8/i.test(LC_ALL || LC_CTYPE || LANG || '')
  ? { ...process.env, LC_ALL: 'C.UTF-8' }
  : process.env;

export default defineConfig({
  testDir: './tests',
  fullyParallel: true,
  // Each worker's first page load waits for the dev server to compile the app on demand; with every
  // worker starting at once that sometimes takes longer than the default 5 s.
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
  webServer: {
    command: 'npm run dev -- --port 4175',
    url: 'http://127.0.0.1:4175',
    reuseExistingServer: !process.env.CI,
  },
});
