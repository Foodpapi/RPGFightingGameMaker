import { defineConfig } from 'vitest/config';

export default defineConfig({
  base: './',
  build: {
    target: 'es2022',
    outDir: 'dist',
    assetsInlineLimit: 0,
  },
  server: {
    host: '0.0.0.0',
    port: 5199,
    strictPort: true,
    // The app is served through a proxied preview host, so any host is allowed.
    allowedHosts: true,
  },
  preview: {
    host: '0.0.0.0',
    port: 5199,
    allowedHosts: true,
  },
  test: {
    environment: 'node',
    include: ['tests/**/*.test.ts'],
    testTimeout: 30000,
    hookTimeout: 30000,
  },
});
