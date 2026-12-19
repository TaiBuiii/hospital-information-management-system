import { defineConfig } from '@playwright/test'

// Chapter 4 of the report: English UI, each test is one documented test case and takes its own screenshots.
// Run: E2E_BASE_URL=http://127.0.0.1:8091 npx playwright test -c chapter4/playwright.config.ts
// Other engines: BROWSER=firefox|webkit (screenshots are then taken only with Chromium).
const browserName = (process.env.BROWSER ?? 'chromium') as 'chromium' | 'firefox' | 'webkit'

export default defineConfig({
  testDir: '.',
  testMatch: /\.spec\.ts$/,
  timeout: 120_000,
  expect: { timeout: 10_000 },
  workers: 1,
  reporter: [['list'], ['json', { outputFile: `../../docs/chapter4/results/e2e-chapter4-${browserName}.json` }]], // relative to this file
  use: {
    browserName,
    baseURL: process.env.E2E_BASE_URL ?? 'http://localhost:8090',
    actionTimeout: 15_000,
  },
})
