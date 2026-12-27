import { defineConfig, devices } from '@playwright/test';

// The real server with the built web app: run `npm run build` first (scripts/browser-test.sh does).
export default defineConfig({
  testDir: '.',
  outputDir: '../node_modules/.cache/browser-results',
  workers: 1,
  timeout: 40_000,
  use: { trace: 'retain-on-failure' },
  projects: [
    { name: 'chromium', use: { ...devices['Desktop Chrome'] } },
    { name: 'firefox', use: { ...devices['Desktop Firefox'] } },
  ],
});
