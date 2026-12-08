import type { SavedTrack } from './playlist';
import { cleanTrackLinks } from './trackLinks';

export const playlistLimit = 100;
const shareKey = 'playlist';
const maxHashLength = 24_000;
const maxNameLength = 80;
const uuid = /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i;

export function sharedPlaylistFromHash(hash: string) {
  if (hash.length > maxHashLength || !hash.startsWith('#' + shareKey + '=')) return null;
  try {
    const parsed: unknown = JSON.parse(new URLSearchParams(hash.slice(1)).get(shareKey) ?? '');
    if (!Array.isArray(parsed)) return null;
    const [version, name, entries] = parsed;
    if (version !== 1 || typeof name !== 'string' || !name.trim() || name.length > maxNameLength
      || !Array.isArray(entries) || !entries.length || entries.length > playlistLimit) return null;
    const tracks = new Map<string, SavedTrack>();
    for (const entry of entries) {
      if (!Array.isArray(entry)) return null;
      const [rawId, title, subtitle, artistId, rawLinks] = entry;
      if (typeof rawId !== 'string' || !uuid.test(rawId) || typeof title !== 'string' || !title.trim()
        || typeof subtitle !== 'string' || typeof artistId !== 'string') return null;
      const id = rawId.toLowerCase();
      if (tracks.has(id)) continue;
      const links = cleanTrackLinks(rawLinks);
      tracks.set(id, {
        track: { id, kind: 'recording', title, subtitle: subtitle || undefined,
          artistId: uuid.test(artistId) ? artistId : undefined },
        links: Object.keys(links).length ? links : undefined,
      });
    }
    return { kind: 'shared' as const, name: name.trim(), tracks: [...tracks.values()] };
  } catch {
    return null;
  }
}

export function playlistShareUrl(base: string, name: string, tracks: SavedTrack[]) {
  const url = new URL(base);
  url.search = '';
  const makeHash = (includeLinks: boolean) => '#' + new URLSearchParams({
    [shareKey]: JSON.stringify([1, name.trim(), tracks.map(({ track, links }) => {
      const entry = [track.id, track.title, track.subtitle ?? '', track.artistId ?? ''];
      if (!includeLinks) return entry;
      const publicLinks = Object.fromEntries(Object.entries(cleanTrackLinks(links)).map(([service, value]) => {
        const direct = new URL(value);
        const id = service === 'Apple Music' ? direct.searchParams.get('i')
          : service === 'YouTube' ? direct.searchParams.get('v') : null;
        direct.search = '';
        direct.hash = '';
        if (id) direct.searchParams.set(service === 'Apple Music' ? 'i' : 'v', id);
        return [service, direct.href];
      }));
      return Object.keys(publicLinks).length ? [...entry, publicLinks] : entry;
    })]),
  });
  const fullHash = makeHash(true);
  url.hash = fullHash.length <= maxHashLength ? fullHash : makeHash(false);
  return sharedPlaylistFromHash(url.hash) ? url.href : null;
}
