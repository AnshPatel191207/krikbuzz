import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// Local development/preview: /api and /ws are proxied to the backend on :4000.
// Production (Vercel): set VITE_API_URL to the backend URL (see .env.example).
const proxy = {
  '/api': { target: 'http://127.0.0.1:4000', changeOrigin: true },
  '/ws': { target: 'ws://127.0.0.1:4000', ws: true },
};

export default defineConfig({
  plugins: [react()],
  server: {
    host: '127.0.0.1',
    port: 5173,
    proxy,
  },
  preview: {
    host: '127.0.0.1',
    port: 4173,
    proxy,
  },
  build: {
    outDir: 'dist',
    sourcemap: false,
  },
});
