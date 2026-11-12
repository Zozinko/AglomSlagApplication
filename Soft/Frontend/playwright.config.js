import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: './tests',
  testMatch: '**/*.spec.js',
  use: {
    browserName: 'chromium',
    launchOptions: { executablePath: process.env.AGLOM_CHROMIUM_PATH }
  }
});
