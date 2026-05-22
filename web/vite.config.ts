import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// In dev (pnpm dev:web) the SPA runs on :5173 and proxies API calls to the
// local services. In production these same paths are served by nginx (see
// web/nginx.conf), so the frontend code never hardcodes a host.
export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    proxy: {
      '/api': {
        target: 'http://localhost:8080',
        changeOrigin: true,
        rewrite: (p) => p.replace(/^\/api/, ''),
      },
      '/ingest-api': {
        target: 'http://localhost:8081',
        changeOrigin: true,
        rewrite: (p) => p.replace(/^\/ingest-api/, ''),
      },
    },
  },
});
