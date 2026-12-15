import basicSsl from '@vitejs/plugin-basic-ssl';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vitest/config';

export default defineConfig(({ mode }) => ({
  // Im Modus `lan` mit selbst signiertem Zertifikat, weil WebGPU am iPhone HTTPS verlangt.
  plugins: [react(), ...(mode === 'lan' ? [basicSsl()] : [])],
  worker: { format: 'es' },
  // Der Decoder lädt libraw.wasm relativ zu seiner eigenen Datei. Das Vorbündeln
  // im Dev-Server würde diesen Pfad zerbrechen.
  optimizeDeps: { exclude: ['@colorhythm/libraw-wasm'], entries: ['index.html'] },
  // Die Python-Umgebung der Referenz hat tausende Dateien, die Vite nichts angehen.
  server: { watch: { ignored: ['**/reference/**', '**/testdata/**'] } },
  test: { include: ['tests/unit/**/*.test.ts'], testTimeout: 120_000 },
}));
