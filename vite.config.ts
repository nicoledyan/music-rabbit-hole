import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { defineConfig, type Plugin } from 'vite';
import { musicApi } from './server/music';

const localMusicApi: Plugin = {
  name: 'local-music-api',
  configureServer(server) {
    const keyFile = resolve(server.config.root, '.env.groq.local');
    if (!process.env.GROQ_API_KEY && existsSync(keyFile)) process.loadEnvFile(keyFile);

    server.middlewares.use('/api/music', async (incoming, outgoing) => {
      const request = new Request('http://localhost/api/music' + (incoming.url ?? ''), {
        method: incoming.method,
      });
      const response = await musicApi(request);
      outgoing.writeHead(response.status, Object.fromEntries(response.headers));
      outgoing.end(await response.text());
    });
  },
};

export default defineConfig({ plugins: [localMusicApi] });
