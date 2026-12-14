import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// mode "web" : aperçu dans un navigateur avec des données d'exemple (sans Electron).
export default defineConfig(({ mode }) => ({
  base: './',
  plugins: [react()],
  build: { outDir: mode === 'web' ? 'web-dist' : 'dist', emptyOutDir: true, chunkSizeWarningLimit: 1200 },
  server: { port: 5173, strictPort: true },
  define: { __WEB_PREVIEW__: JSON.stringify(mode === 'web') },
}));
