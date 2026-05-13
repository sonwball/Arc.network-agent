import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  server: {
    host: '0.0.0.0',
    port: 5173,
    allowedHosts: ['217.216.72.101', 'localhost', '127.0.0.1'],
    proxy: {
      '/api': 'http://127.0.0.1:8091',
    },
  },
  preview: {
    host: '0.0.0.0',
    port: 4173,
    allowedHosts: ['217.216.72.101', 'localhost', '127.0.0.1'],
  },
});
