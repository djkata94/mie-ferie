// Test end-to-end di mie-ferie: il sito vero in Chromium, con Supabase finto (e2e/finto-supabase.js).
// Si lanciano con:  npm run e2e
// Porta 8799: diversa da 8765, dove nel browser di prova può esserci la sessione vera di Gabriele.
const { defineConfig, devices } = require('@playwright/test');

module.exports = defineConfig({
  testDir: 'e2e',
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [['list'], ['html', { open: 'never' }]] : 'list',
  use: {
    baseURL: 'http://localhost:8799',
    locale: 'it-IT',
    timezoneId: 'Europe/Rome',
    trace: 'retain-on-failure'
  },
  projects: [
    { name: 'pc', use: { ...devices['Desktop Chrome'] } },
    { name: 'telefono', use: { ...devices['Pixel 7'] } }
  ],
  webServer: {
    command: 'node scripts/serve.js 8799',
    url: 'http://localhost:8799',
    reuseExistingServer: !process.env.CI
  }
});
