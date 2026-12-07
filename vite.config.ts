import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { defineConfig, type Plugin } from 'vite';
import { musicApi } from './server/music';
import { playlistApi, playlistBodyLimit } from './server/playlist';

const localMusicApi: Plugin = {
  name: 'local-music-api',
  configureServer(server) {
    const keyFile = resolve(server.config.root, '.env.groq.local');
    if (!process.env.GROQ_API_KEY && existsSync(keyFile)) process.loadEnvFile(keyFile);

    const playlistEnv = resolve(server.config.root, '.env.playlist.local');
    if (existsSync(playlistEnv)) process.loadEnvFile(playlistEnv);

    server.middlewares.use('/api/playlist', async (incoming, outgoing) => {
      const method = incoming.method ?? 'GET';
      const headers = new Headers();
      for (const key of ['origin', 'music-user-token']) {
        const value = incoming.headers[key];
        if (typeof value === 'string') headers.set(key, value);
      }
      let body: string | undefined;
      if (method === 'POST') {
        incoming.setEncoding('utf8');
        body = '';
        for await (const chunk of incoming) {
          body += chunk;
          if (body.length > playlistBodyLimit) {
            outgoing.writeHead(413, { 'Content-Type': 'application/json' });
            outgoing.end(JSON.stringify({ error: 'Playlist request is too large.' }));
            return;
          }
        }
      }
      const request = new Request('http://' + (incoming.headers.host ?? '127.0.0.1') + '/api/playlist' + (incoming.url ?? ''), { method, headers, body });
      const response = await playlistApi(request);
      outgoing.writeHead(response.status, Object.fromEntries(response.headers));
      outgoing.end(await response.text());
    });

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
