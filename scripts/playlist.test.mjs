import assert from 'node:assert/strict';
import { generateKeyPairSync, verify } from 'node:crypto';
import { test } from 'node:test';
import { playlistApi } from '../server/playlist.ts';

const origin = 'https://music-rabbit-hole.vercel.app';
const url = origin + '/api/playlist';
const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
process.env.APPLE_TEAM_ID = 'test-team';
process.env.APPLE_KEY_ID = 'test-key';
process.env.APPLE_PRIVATE_KEY = privateKey.export({ type: 'pkcs8', format: 'pem' }).replaceAll('\n', '\\n');

function post(action, ids, requestOrigin = origin) {
  return playlistApi(new Request(url, {
    method: 'POST',
    headers: { Origin: requestOrigin, 'Music-User-Token': 'test-token' },
    body: JSON.stringify({ action, ids, name: 'Late night finds' }),
  }));
}

test('signs an expiring origin-bound browser token', async () => {
  const response = await playlistApi(new Request(url + '?apple-token'));
  assert.equal(response.headers.get('cache-control'), 'no-store');
  const { token } = await response.json();
  const [header, payload, sig] = token.split('.');
  const claims = JSON.parse(Buffer.from(payload, 'base64url'));
  assert.deepEqual(claims.origin, [origin]);
  assert.equal(claims.exp - claims.iat, 300);
  assert(verify('sha256', Buffer.from(header + '.' + payload),
    { key: publicKey, dsaEncoding: 'ieee-p1363' }, Buffer.from(sig, 'base64url')));
});

test('rejects cross-origin requests and invalid track IDs', async () => {
  assert.equal((await post('check', ['123'], 'https://example.com')).status, 403);
  assert.equal((await post('check', ['invalid'])).status, 400);
});

test('handles a malformed signing key', async () => {
  const original = process.env.APPLE_PRIVATE_KEY;
  try {
    process.env.APPLE_PRIVATE_KEY = 'invalid';
    assert.equal((await playlistApi(new Request(url + '?apple-token'))).status, 503);
  } finally {
    process.env.APPLE_PRIVATE_KEY = original;
  }
});

test('checks storefront availability and saves matching songs in order', async t => {
  const writes = [];
  t.mock.method(globalThis, 'fetch', async (input, options) => {
    const path = new URL(input).pathname;
    if (path === '/v1/me/storefront') return Response.json({ data: [{ id: 'ca' }] });
    if (path === '/v1/catalog/ca/songs') return Response.json({ data: [{ id: '123' }, { id: '789' }] });
    assert.equal(path, '/v1/me/library/playlists');
    writes.push(JSON.parse(options.body));
    return Response.json({ data: [{ id: 'p.example' }] }, { status: 201 });
  });
  assert.deepEqual(await (await post('check', ['789', '456', '123'])).json(), { available: ['789', '123'] });
  assert.deepEqual(await (await post('save', ['789', '456', '123'])).json(), { available: ['789', '123'] });
  assert.equal(writes.length, 0);
  assert.deepEqual(await (await post('save', ['789', '123'])).json(), { id: 'p.example', count: 2 });
  assert.deepEqual(writes, [{
    attributes: { name: 'Late night finds', isPublic: false },
    relationships: { tracks: { data: [{ id: '789', type: 'songs' }, { id: '123', type: 'songs' }] } },
  }]);
});
