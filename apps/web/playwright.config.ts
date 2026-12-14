import { defineConfig } from '@playwright/test';
export default defineConfig({
  testDir: 'tests',
  timeout: 120000,
  workers: 1,
  reporter: 'list',
  use: {
    baseURL: 'http://127.0.0.1:4174',
    actionTimeout: 10000,
    navigationTimeout: 15000,
    channel: process.env.PLAYWRIGHT_CHROME_CHANNEL || 'chrome',
    trace: 'retain-on-failure',
  },
  webServer: [
    {
      command: 'npm run preview -- --port 4174 --strictPort',
      url: 'http://127.0.0.1:4174',
      reuseExistingServer: false,
      timeout: 30000,
    },
    {
      command: 'npm run dev -- --port 4175 --strictPort --bypass-lock',
      url: 'http://127.0.0.1:4175',
      reuseExistingServer: false,
      timeout: 30000,
    },
  ],
});
