import basicSsl from '@vitejs/plugin-basic-ssl';
import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';
import { defineConfig } from 'vitest/config';

export default defineConfig(({ mode }) => ({
  // Im Modus `lan` mit selbst signiertem Zertifikat, weil WebGPU am iPhone HTTPS verlangt.
  plugins: [
    react(),
    ...(mode === 'lan' ? [basicSsl()] : []),
    VitePWA({
      // Neue Fassungen erst nach Zustimmung, sonst ginge ein offenes Foto verloren.
      registerType: 'prompt',
      manifest: {
        name: 'Dunkelkammer',
        short_name: 'Dunkelkammer',
        description: 'RAW-Fotos wie echten Film entwickeln, komplett auf dem Gerät.',
        lang: 'de',
        display: 'standalone',
        background_color: '#161616',
        theme_color: '#161616',
        icons: [
          { src: 'icon-192.png', sizes: '192x192', type: 'image/png' },
          { src: 'icon-512.png', sizes: '512x512', type: 'image/png' },
          { src: 'icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
      },
      workbox: {
        // Alles vorab laden, damit die App nach dem ersten Besuch offline läuft.
        globPatterns: ['**/*.{js,css,html,wasm,json,f16,f32,txt,png,svg}'],
        maximumFileSizeToCacheInBytes: 3_000_000,
      },
    }),
  ],
  worker: { format: 'es' },
  // Der Decoder lädt libraw.wasm relativ zu seiner eigenen Datei. Das Vorbündeln
  // im Dev-Server würde diesen Pfad zerbrechen.
  optimizeDeps: { exclude: ['@colorhythm/libraw-wasm'], entries: ['index.html'] },
  // Die Python-Umgebung der Referenz hat tausende Dateien, die Vite nichts angehen.
  server: { watch: { ignored: ['**/reference/**', '**/testdata/**'] } },
  test: { include: ['tests/unit/**/*.test.ts'], testTimeout: 120_000 },
}));
