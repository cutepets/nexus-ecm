import { defineConfig, devices } from '@playwright/test';

/**
 * Dev2 Shared Playwright Base Configuration
 * Managed by C:\Dev2\_workspace\templates\quality-gate
 *
 * Standards:
 * - Always parameterize baseURL via PLAYWRIGHT_BASE_URL (isolated CI/test ports, e.g. 3103)
 * - Prefer `data-testid` locators over Vietnamese/localized UI copy
 * - Keep CI suite focused on critical business journeys (5-10 specs)
 */
const baseURL = process.env.PLAYWRIGHT_BASE_URL || 'http://127.0.0.1:3103';

export default defineConfig({
  testDir: './tests/e2e',
  fullyParallel: false,
  forbidOnly: Boolean(process.env.CI),
  retries: process.env.CI ? 1 : 0,
  workers: process.env.CI ? 1 : undefined,
  timeout: 30_000,
  expect: {
    timeout: 8_000,
  },
  reporter: process.env.CI
    ? [['list'], ['html', { open: 'never', outputFolder: 'playwright-report' }]]
    : [['list']],
  use: {
    baseURL,
    testIdAttribute: 'data-testid',
    trace: 'on-first-retry',
    screenshot: 'only-on-failure',
    video: 'retain-on-failure',
    actionTimeout: 10_000,
  },
  projects: [
    {
      name: 'chromium',
      use: { ...devices['Desktop Chrome'] },
    },
  ],
});
