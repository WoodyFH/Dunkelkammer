import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: 'tests/e2e',
  timeout: 300_000,
  // Die Läufe messen Zeiten und dürfen sich nicht gegenseitig bremsen.
  workers: 1,
  reporter: 'list',
  use: {
    baseURL: 'http://localhost:4173',
    // Das installierte Chrome nutzt die echte Grafikkarte, kein Download nötig.
    channel: 'chrome',
    // Feste Farben für die Pixelvergleiche.
    launchOptions: { args: ['--force-color-profile=srgb', '--enable-unsafe-webgpu'] },
  },
  webServer: {
    command: 'npm run build && npm run preview -- --port 4173 --strictPort',
    url: 'http://localhost:4173',
    reuseExistingServer: false,
  },
});
