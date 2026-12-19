import react from '@vitejs/plugin-react';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  plugins: [react()],
  // The Stellar SDK expects Node's `global`; browsers call it globalThis.
  define: { global: 'globalThis' },
  server: {
    port: 5173,
    // In development the API runs separately (npm run dev -w @leaktrace/api).
    proxy: { '/api': 'http://localhost:8787' },
  },
  test: {
    environment: 'node',
  },
});
