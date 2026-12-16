import { defineConfig } from '@playwright/test';

export default defineConfig({
  timeout: 300_000,
  // Die Läufe messen Zeiten und dürfen sich nicht gegenseitig bremsen.
  workers: 1,
  reporter: 'list',
  use: {
    // Das installierte Chrome nutzt die echte Grafikkarte, kein Download nötig.
    channel: 'chrome',
    // Feste Farben für die Pixelvergleiche.
    launchOptions: { args: ['--force-color-profile=srgb', '--enable-unsafe-webgpu'] },
  },
  projects: [
    // Ohne Bewegung, damit kein Test mitten in einer Überblendung misst. Die
    // Bewegungen selbst prüft motion.spec.ts und schaltet sie dort ein.
    {
      name: 'app',
      testDir: 'tests/e2e',
      use: { baseURL: 'http://localhost:4180', contextOptions: { reducedMotion: 'reduce' } },
    },
    // Lädt Module direkt, braucht deshalb den Entwicklungsserver.
    { name: 'gpu', testDir: 'tests/gpu', use: { baseURL: 'http://localhost:5190' } },
  ],
  webServer: [
    {
      command: 'npx vite build --outDir dist-test && npx vite preview --outDir dist-test --port 4180 --strictPort',
      url: 'http://localhost:4180',
      reuseExistingServer: false,
    },
    {
      command: 'npx vite --port 5190 --strictPort --bypass-lock',
      url: 'http://localhost:5190',
      reuseExistingServer: false,
    },
  ],
});
