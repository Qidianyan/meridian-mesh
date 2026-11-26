import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

function agenticCorsPlugin() {
  return {
    name: 'meridian-agentic-cors',
    configureServer(server: { middlewares: { use: (fn: (req: { url?: string }, res: { setHeader: (k: string, v: string) => void }, next: () => void) => void) => void } }) {
      server.middlewares.use((req, res, next) => {
        const url = req.url ?? '';
        if (
          url.endsWith('.json') ||
          url.includes('/.well-known/') ||
          url.endsWith('/runtime.js') ||
          url.includes('/peers/')
        ) {
          res.setHeader('Access-Control-Allow-Origin', '*');
          res.setHeader('Access-Control-Allow-Methods', 'GET, HEAD, OPTIONS');
          res.setHeader('Cache-Control', 'no-store');
        }
        next();
      });
    },
  };
}

export default defineConfig({
  base: './',
  plugins: [react(), agenticCorsPlugin()],
  build: {
    target: 'es2022',
    outDir: 'dist',
    sourcemap: false,
  },
});
