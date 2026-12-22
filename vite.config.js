import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

import { handle } from './supabase/functions/unfurl/handler.ts';

// Exercise the same page reader locally without a deployed function or a Supabase account.
function installReader(server) {
  server.middlewares.use('/api/unfurl', async (req, res) => {
    if (req.method !== 'POST' || req.headers['content-type'] !== 'application/json' ||
        req.headers['sec-fetch-site'] === 'cross-site') return res.writeHead(403).end();
    try {
      let body = '';
      req.setEncoding('utf8');
      for await (const chunk of req) {
        body += chunk;
        if (body.length > 8192) return res.writeHead(413).end();
      }
      const response = await handle(new Request('http://localhost/api/unfurl', { method: 'POST', body }));
      res.writeHead(response.status, { 'Content-Type': 'application/json' }).end(await response.text());
    } catch {
      res.writeHead(502).end();
    }
  });
}

export default defineConfig({
  base: './',
  plugins: [react(), { name: 'link-reader', configureServer: installReader, configurePreviewServer: installReader }],
  build: { target: 'es2022', chunkSizeWarningLimit: 900 },
});
