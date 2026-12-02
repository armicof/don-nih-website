import { defineConfig } from 'cypress';

const baseUrl =
  process.env.CYPRESS_BASE_URL ||
  process.env.E2E_BASE_URL ||
  'http://127.0.0.1:8000';

export default defineConfig({
  e2e: {
    baseUrl,
    specPattern: 'e2e/**/*.cy.{ts,tsx}',
    supportFile: 'e2e/support/e2e.ts',
    video: false,
    screenshotOnRunFailure: true,
    setupNodeEvents(_on, config) {
      config.env.E2E_BASE_URL =
        process.env.E2E_BASE_URL || baseUrl;
      config.env.E2E_ADMIN_EMAIL =
        process.env.E2E_ADMIN_EMAIL || '';
      config.env.E2E_ADMIN_PASSWORD =
        process.env.E2E_ADMIN_PASSWORD || '';
      return config;
    },
  },
});