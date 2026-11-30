import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import basicSsl from '@vitejs/plugin-basic-ssl';
import tailwind from '@tailwindcss/vite';
import { fileURLToPath } from 'node:url';

export default defineConfig({
  plugins: [react(), tailwind(), basicSsl({ domains: ['localhost'] })],
  server: {
    host: 'localhost',
    port: 3443,
    strictPort: true,
    fs: { allow: [fileURLToPath(new URL('..', import.meta.url))] },
    proxy: {
      '/api': {
        target: process.env.VOLUNTRACK_API_ORIGIN ?? 'http://127.0.0.1:3000',
        rewrite: (path) => path.replace(/^\/api(?=\/|$)/, ''),
      },
    },
  },
});
