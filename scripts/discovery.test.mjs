import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';
import { createServer } from 'vite';

const vite = await createServer({ configFile: false, server: { middlewareMode: true, ws: false, hmr: false, watch: null }, optimizeDeps: { noDiscovery: true } });
after(() => vite.close());
const { musicApi } = await vite.ssrLoadModule('/server/music.ts');
const { saveArtistMatch, discoveryId } = await vite.ssrLoadModule('/src/artistCache.ts');
const mb = n => '00000000-0000-0000-0000-' + String(n).padStart(12, '0');

test('artist matches survive reloads, expire and never apply to songs', t => {
  const storage = new Map();
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
    getItem: key => storage.get(key), setItem: (key, value) => storage.set(key, value),
  } });
  const artist = { kind: 'artist', id: 'apple:1' };
  saveArtistMatch(artist, mb(1));
  assert.equal(discoveryId(artist), mb(1));
  assert.equal(discoveryId({ ...artist, kind: 'recording' }), artist.id);
  t.mock.method(Date, 'now', () => Number.MAX_SAFE_INTEGER);
  assert.equal(discoveryId(artist), artist.id);
});

test('catalog outage allows verified Apple suggestions, excluding ambiguous and large audiences', async t => {
  configureApple();
  const calls = [];
  t.mock.method(globalThis, 'fetch', async url => {
    calls.push(url.hostname);
    if (url.hostname === 'query.wikidata.org') {
      const bindings = [1, 2, 3, 4, 5].map(n => ({ apple: { value: String(n) }, mb: { value: mb(n) } }));
      bindings.push({ apple: { value: '4' }, mb: { value: mb(8) } });
      return Response.json({ results: { bindings } });
    }
    if (url.hostname === 'api.listenbrainz.org') return Response.json([2, 3, 4].map(n =>
      ({ artist_mbid: mb(n), total_user_count: n === 2 ? 3000 : 2999 })));
    if (url.pathname.endsWith('/similar-artists')) return Response.json({ data: [2, 4, 3, 5].map(n =>
      ({ id: String(n), attributes: { name: 'Artist ' + n } })) });
    if (url.pathname.endsWith('/top-songs')) return Response.json({ data: [{ id: '10', attributes: {
      name: 'Song', playParams: { id: '10' }, url: 'https://music.apple.com/us/song/10',
    } }] });
    return new Response(null, { status: 503 });
  });
  const response = await musicApi(new Request('http://localhost/api/music?action=branch&kind=artist&id=apple:1&title=Seed'));
  const data = await response.json();
  assert.equal(data.resolvedArtistId, mb(1));
  assert.ok(calls.includes('labs.api.listenbrainz.org'));
  assert.deepEqual(data.picks.filter(p => p.deepCut).map(p => p.id), ['apple:3']);
  assert.equal(data.picks.length, 3);
});

function configureApple() {
  process.env.APPLE_TEAM_ID = process.env.APPLE_KEY_ID = 'test';
  process.env.APPLE_PRIVATE_KEY = generateKeyPairSync('ec', { namedCurve: 'P-256' }).privateKey.export({ type: 'pkcs8', format: 'pem' });
}

function songSearch(q) {
  return musicApi(new Request('http://localhost/api/music?action=search&kind=recording&' + q));
}

function catalogSong(n, title) {
  return { id: mb(n), title, 'artist-credit': [{ artist: { name: 'Artist' } }] };
}

test('typeahead recovers from link failures, preserving versions and different artists', async t => {
  configureApple();
  t.mock.method(globalThis, 'fetch', async url => {
    if (url.pathname === '/ws/2/recording') return Response.json({ recordings: [catalogSong(11, 'Home')] });
    if (url.hostname !== 'api.music.apple.com') return new Response(null, { status: 503 });
    const data = ['Home', 'Home', ' HOME ', 'Home (Remix)', 'Home', 'Home (Live)'].map((name, i) => ({
      id: String(i + 1), attributes: { name, artistName: i === 4 ? 'Other' : 'Artist',
        playParams: { id: String(i + 1) }, url: i ? 'https://music.apple.com/us/song/' + (i + 1) : 'https://example.org/' },
    }));
    return Response.json({ results: { songs: { data } } });
  });
  const response = await songSearch('q=home&prefix=1');
  assert.equal(response.status, 200);
  assert.deepEqual((await response.json()).map(row => row.id), ['apple:2', 'apple:4', 'apple:5', 'apple:6']);
});

test('failed link and fallback services produce a retryable uncached response', async t => {
  configureApple();
  t.mock.method(globalThis, 'fetch', async url => url.pathname === '/ws/2/recording'
    ? Response.json({ recordings: [catalogSong(20, 'Storm')] }) : new Response(null, { status: 503 }));
  const response = await songSearch('q=storm&fallback=1');
  assert.equal(response.status, 503);
  assert.equal(response.headers.get('cache-control'), 'no-store');
});

test('partial service failure retains playable primary results', async t => {
  t.mock.method(globalThis, 'fetch', async url => {
    if (url.pathname === '/ws/2/recording') return Response.json({ recordings: [
      catalogSong(30, 'Summer'), catalogSong(31, 'Summer (Live)'),
    ] });
    if (url.pathname.endsWith(mb(31))) return Response.json({ relations: [
      { url: { resource: 'https://music.apple.com/us/song/31' } },
    ] });
    return new Response(null, { status: 503 });
  });
  const response = await songSearch('q=summer');
  assert.deepEqual((await response.json()).map(row => row.id), [mb(31)]);
});

test('genuine empty results are successful and uncached', async t => {
  t.mock.method(globalThis, 'fetch', async () => Response.json({ recordings: [] }));
  const response = await songSearch('q=nomatches');
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), []);
  assert.equal(response.headers.get('cache-control'), 'no-store');
});

test('shared playlists retain playable Apple links and distinct versions without tracking parameters', async () => {
  const { playlistShareUrl, sharedPlaylistFromHash } = await vite.ssrLoadModule('/src/playlistShare.ts');
  const tracks = ['Home', 'Home (Live)'].map((title, i) => ({
    track: { kind: 'recording', title, subtitle: 'Artist', id: 'apple:' + (i + 1) },
    links: { 'Apple Music': 'https://music.apple.com/us/album/home/123?i=' + (i + 1) + '&utm_source=test' },
  }));
  const url = new URL(playlistShareUrl('https://example.org/?private=1', 'Test', tracks));
  assert.equal(url.search, '');
  const shared = sharedPlaylistFromHash(url.hash);
  assert.deepEqual(shared.tracks.map(row => row.track.title), ['Home', 'Home (Live)']);
  assert.deepEqual(shared.tracks.map(row => row.links['Apple Music']), [
    'https://music.apple.com/us/album/home/123?i=1', 'https://music.apple.com/us/album/home/123?i=2',
  ]);
});
