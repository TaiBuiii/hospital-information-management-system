import { defineConfig } from '@playwright/test'

// Runs against a running stack (docker compose). Override with E2E_BASE_URL.
// BROWSER=firefox|webkit runs the same flows on another engine (browser compatibility).
const browserName = (process.env.BROWSER ?? 'chromium') as 'chromium' | 'firefox' | 'webkit'

export default defineConfig({
  testDir: './tests',
  timeout: 120_000,
  expect: { timeout: 10_000 },
  workers: 1, // the flows share one database
  reporter: process.env.E2E_JSON
    ? [['list'], ['json', { outputFile: process.env.E2E_JSON }]]
    : [['list']],
  use: {
    browserName,
    baseURL: process.env.E2E_BASE_URL ?? 'http://localhost:8090',
    screenshot: 'only-on-failure',
    trace: 'retain-on-failure',
    actionTimeout: 15_000,
  },
})
