import { sign } from 'node:crypto';

export const playlistBodyLimit = 64 * 1024;
const appleBodyLimit = 4096;
const noStore = { 'Cache-Control': 'no-store' };

function appleSettings() {
  const team = process.env.APPLE_TEAM_ID?.trim();
  const kid = process.env.APPLE_KEY_ID?.trim();
  const key = process.env.APPLE_PRIVATE_KEY?.replaceAll('\\n', '\n').trim();
  const origins = ['https://music-rabbit-hole.vercel.app',
    ...(!process.env.VERCEL ? ['http://127.0.0.1:4179'] : []),
    ...(process.env.APPLE_MUSIC_ORIGINS?.split(',').map(origin => origin.trim()) ?? [])];
  return team && kid && key && origins.length ? { team, kid, key, origins } : null;
}

function developerToken(config: NonNullable<ReturnType<typeof appleSettings>>, origin?: string) {
  const encode = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url');
  const iat = Math.floor(Date.now() / 1000);
  const body = encode({ alg: 'ES256', kid: config.kid }) + '.' +
    encode({ iss: config.team, iat, exp: iat + 300, ...(origin ? { origin: [origin] } : {}) });
  const signature = sign('sha256', Buffer.from(body), { key: config.key, dsaEncoding: 'ieee-p1363' });
  return body + '.' + signature.toString('base64url');
}

async function spotifyImport(request: Request) {
  const reply = (data: object, status = 200) => Response.json(data, { status, headers: noStore });
  if (request.method !== 'POST') return reply({ error: 'Unsupported request.' }, 405);
  if (request.headers.get('origin') !== new URL(request.url).origin) {
    return reply({ error: 'Invalid request origin.' }, 403);
  }

  let tracklist: { title: string; artists?: string }[];
  try {
    const raw = await request.text();
    if (raw.length > playlistBodyLimit) return reply({ error: 'Playlist request is too large.' }, 413);
    const tracks: unknown = JSON.parse(raw).tracks;
    if (!Array.isArray(tracks) || !tracks.length || tracks.length > 100) throw new Error('Invalid tracks');
    tracklist = tracks.map(track => {
      const title = typeof track?.title === 'string' ? track.title.trim() : '';
      const artist = typeof track?.artist === 'string' ? track.artist.trim() : '';
      if (!title || title.length > 200 || artist.length > 200) throw new Error('Invalid track');
      return { title, ...(artist ? { artists: artist } : {}) };
    });
  } catch {
    return reply({ error: 'Couldn’t read the playlist.' }, 400);
  }

  try {
    const response = await fetch('https://soundiiz.com/go/import-playlist', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: 'Music Rabbit Hole', destination: 'spotify', tracklist }),
      signal: AbortSignal.timeout(8000),
      redirect: 'error',
    });
    if (!response.ok) throw new Error('Importer unavailable');
    const data = await response.json();
    const share = new URL(data.shareUrl);
    if (share.origin !== 'https://soundiiz.com' || share.username || share.password
      || !/^\/go\/import-playlist\/[a-f\d]{32}$/.test(share.pathname) || share.search || share.hash) {
      throw new Error('Invalid import link');
    }
    return reply({ url: share.href });
  } catch {
    return reply({ error: 'Couldn’t prefill the Spotify importer. Try the copy option below.' }, 502);
  }
}

type AppleRequest = (path: string, options?: RequestInit) => Promise<Response>;
type ApplePlaylist = { id: string; attributes?: { name?: string; canEdit?: boolean; dateAdded?: string } };
type AppleTrack = { id: string; type?: string; attributes?: { playParams?: { catalogId?: string } } };
const libraryPlaylists = '/v1/me/library/playlists';
const playlistIdPattern = /^[a-zA-Z0-9._-]{1,180}$/;

async function appleData<T>(request: AppleRequest, path: string): Promise<T> {
  const response = await request(path);
  if (!response.ok) throw Object.assign(new Error('Apple Music lookup failed'), { status: response.status });
  return response.json();
}

async function applePages<T>(request: AppleRequest, path: string): Promise<T[]> {
  const results: T[] = [];
  let next: string | undefined = path;
  const visited = new Set<string>();
  while (next) {
    const url = new URL(next, 'https://api.music.apple.com');
    if (url.origin !== 'https://api.music.apple.com' || url.pathname !== path || url.username || url.password
      || visited.has(url.href) || visited.size >= 50) throw new Error('Couldn’t read all Apple Music results');
    visited.add(url.href);
    const page: { data: T[]; next?: string } = await appleData(request, url.pathname + url.search);
    results.push(...page.data);
    next = page.next;
  }
  return results;
}

function normalizedName(name: string) {
  return name.trim().normalize('NFC').toLowerCase();
}

export async function playlistApi(request: Request) {
  const url = new URL(request.url);
  if (url.searchParams.has('spotify-import')) return spotifyImport(request);
  const config = appleSettings();
  const apple = config?.origins.includes(url.origin) ? config : null;
  const reply = (data: object, status = 200) => Response.json(data, { status, headers: noStore });
  const fail = (error: string, status: number) => reply({ error }, status);
  if (request.method === 'GET' && !url.searchParams.has('apple-token')) {
    return reply({ apple: Boolean(apple) });
  }
  if (!apple) return fail('Apple Music export isn’t configured for this site.', 503);
  if (request.method === 'GET') {
    try {
      return reply({ token: developerToken(apple, url.origin) });
    } catch {
      return fail('Apple Music credentials couldn’t be loaded.', 503);
    }
  }
  if (request.method !== 'POST') return fail('Unsupported request.', 405);
  if (request.headers.get('origin') !== url.origin) return fail('Invalid request origin.', 403);
  const token = request.headers.get('music-user-token');
  if (!token || token.length > 4096 || !/^[A-Za-z0-9_.~+/=-]+$/.test(token)) return fail('Connect Apple Music first.', 401);

  let ids: unknown;
  let name: unknown;
  let action: unknown;
  let destination: unknown;
  try {
    const raw = await request.text();
    if (raw.length > appleBodyLimit) return fail('Playlist request is too large.', 413);
    ({ ids, name, action, destination } = JSON.parse(raw));
  } catch {
    return fail('Invalid playlist request.', 400);
  }
  if (action !== 'find' && (!Array.isArray(ids) || !ids.length || ids.length > 100
    || !ids.every(id => typeof id === 'string' && /^\d{1,20}$/.test(id)))) {
    return fail('Choose tracks with Apple Music links.', 400);
  }
  if (action !== 'check' && action !== 'save' && action !== 'find' && action !== 'append') {
    return fail('Invalid playlist action.', 400);
  }
  if (action !== 'check' && (typeof name !== 'string' || !name.trim() || name.length > 100)) {
    return fail('Enter a playlist name.', 400);
  }
  if (action === 'append' && (typeof destination !== 'string' || !playlistIdPattern.test(destination)
    || destination === '.' || destination === '..')) return fail('Choose an Apple Music playlist.', 400);
  try {
    const headers = { Authorization: 'Bearer ' + developerToken(apple), 'Music-User-Token': token, 'Content-Type': 'application/json' };
    const requestApple = (path: string, options?: RequestInit) => fetch('https://api.music.apple.com' + path, {
      ...options, headers, redirect: 'error', signal: AbortSignal.timeout(15_000),
    });
    const title = typeof name === 'string' ? name.trim() : '';
    if (action === 'find') {
      const playlists = await applePages<ApplePlaylist>(requestApple, libraryPlaylists);
      return reply({ destinations: playlists.flatMap(({ id, attributes }) =>
        attributes?.canEdit === true && typeof id === 'string' && playlistIdPattern.test(id)
          && typeof attributes.name === 'string' && normalizedName(attributes.name) === normalizedName(title)
          ? [{ id, name: attributes.name, dateAdded: attributes.dateAdded }] : []) });
    }
    if (!Array.isArray(ids)) return fail('Choose tracks with Apple Music links.', 400);
    const storefrontResponse = await requestApple('/v1/me/storefront');
    if (storefrontResponse.status === 401 || storefrontResponse.status === 403) {
      return fail('Apple Music couldn’t authorize the export. Check your Apple Music subscription and reconnect.', 401);
    }
    if (!storefrontResponse.ok) return fail('Couldn’t check your Apple Music region.', 502);
    const storefront: unknown = (await storefrontResponse.json()).data?.[0]?.id;
    if (typeof storefront !== 'string' || !/^[a-z]{2}$/.test(storefront)) {
      return fail('Couldn’t identify your Apple Music region.', 502);
    }
    const catalog = await requestApple('/v1/catalog/' + storefront + '/songs?' + new URLSearchParams({ ids: [...new Set(ids)].join(',') }));
    if (!catalog.ok) return fail('Couldn’t check track availability in Apple Music.', 502);
    const songs = (await catalog.json()).data as { id: string }[];
    const available = new Set(songs.map(song => song.id));
    const eligible = ids.filter(id => available.has(id));
    if (action === 'check' || eligible.length !== ids.length) return reply({ available: eligible });
    if (action === 'append' && typeof destination === 'string') {
      const path = libraryPlaylists + '/' + encodeURIComponent(destination);
      const playlist = (await appleData<{ data: ApplePlaylist[] }>(requestApple, path)).data[0];
      if (playlist?.attributes?.canEdit !== true || typeof playlist.attributes.name !== 'string'
        || normalizedName(playlist.attributes.name) !== normalizedName(title)) {
        return fail('The selected playlist changed. Look it up again.', 409);
      }
      const tracks = await applePages<AppleTrack>(requestApple, path + '/tracks');
      const existing = new Set(tracks.flatMap(track => track.attributes?.playParams?.catalogId
        ? [track.attributes.playParams.catalogId] : track.type === 'songs' ? [track.id] : []));
      const fresh = [...new Set(eligible)].filter(id => !existing.has(id));
      if (fresh.length) {
        const response = await requestApple(path + '/tracks', {
          method: 'POST',
          body: JSON.stringify({ data: fresh.map(id => ({ id, type: 'songs' })) }),
        });
        if (!response.ok) throw Object.assign(new Error('Apple Music could not add tracks'), { status: response.status });
      }
      return reply({ id: destination, count: fresh.length, skipped: eligible.length - fresh.length });
    }
    const response = await requestApple('/v1/me/library/playlists', {
      method: 'POST',
      body: JSON.stringify({
        attributes: { name: title, isPublic: false },
        relationships: { tracks: { data: ids.map(id => ({ id, type: 'songs' })) } },
      }),
    });
    if (response.status === 401 || response.status === 403) return fail('Apple Music couldn’t authorize the export. Reconnect and try again.', 401);
    if (response.status === 429) return fail('Apple Music is busy. Try again in a moment.', 429);
    if (!response.ok) return fail('Apple Music couldn’t create the playlist.', 502);
    const id: unknown = (await response.json()).data?.[0]?.id;
    if (typeof id !== 'string' || !id) return fail('Check your Apple Music library before trying again.', 502);
    return reply({ id, count: ids.length });
  } catch (error) {
    const status = (error as { status?: number }).status;
    if (status === 401 || status === 403) return fail('Apple Music couldn’t authorize the export. Reconnect and try again.', 401);
    if (status === 429) return fail('Apple Music is busy. Try again in a moment.', 429);
    return fail(action === 'find' ? 'Couldn’t check your Apple Music playlists. Try again.'
      : 'Couldn’t confirm the export. Check your Apple Music library before trying again.', 502);
  }
}
