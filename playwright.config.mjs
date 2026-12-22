import { defineConfig } from '@playwright/test'
// End-to-end tests: npx playwright test   (starts the dev server itself; Chrome: set E2E_CHROME if it is elsewhere)
// E2E_URL=http://… runs the same tests against another build, e.g. the version before a fix.
const url = process.env.E2E_URL || 'http://localhost:5199'
const chrome = process.env.E2E_CHROME || '/usr/bin/google-chrome'
export default defineConfig({
  testDir: 'tests/e2e', testMatch: '**/*.e2e.mjs', outputDir: process.env.E2E_OUT || 'test-results',
  timeout: 60_000, expect: { timeout: 8000 }, workers: 2, fullyParallel: true, retries: 0, reporter: [['list']],
  use: { baseURL: url, launchOptions: { executablePath: chrome }, trace: 'off', actionTimeout: 8000 },
  webServer: process.env.E2E_URL ? undefined : { command: 'npx vite --port 5199 --strictPort', url, reuseExistingServer: true, env: { VITE_EDITION: 'tradermath' } },
  projects: [
    { name: 'desktop', use: { viewport: { width: 1600, height: 1000 } } },
    { name: 'laptop', use: { viewport: { width: 1366, height: 768 } } },
    { name: 'fold', use: { viewport: { width: 884, height: 1000 }, hasTouch: true } },
    { name: 'phone', use: { viewport: { width: 412, height: 915 }, hasTouch: true, isMobile: true } },
  ],
})
