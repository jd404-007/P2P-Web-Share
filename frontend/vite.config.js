import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: {
      // Node.js polyfills for browser compilation
      buffer: 'buffer',
      events: 'events',
      process: 'process/browser',
      stream: 'stream-browserify',
      util: 'util',
    }
  }
});
