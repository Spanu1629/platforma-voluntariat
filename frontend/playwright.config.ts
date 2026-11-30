import { defineConfig, devices } from '@playwright/test';

export default defineConfig({
  testDir: './tests',
  fullyParallel: true,
  use: {
    ...devices['Desktop Chrome'],
    baseURL: 'https://localhost:3443',
    ignoreHTTPSErrors: true,
    locale: 'ro-RO',
    timezoneId: 'Europe/Bucharest',
  },
  webServer: {
    command: 'npm run dev',
    port: 3443,
    reuseExistingServer: !process.env.CI,
  },
  projects: [
    { name: 'flows', testMatch: '**/*.spec.ts', testIgnore: '**/*.visual.spec.ts' },
    { name: 'visual', testMatch: '**/*.visual.spec.ts' },
  ],
});
