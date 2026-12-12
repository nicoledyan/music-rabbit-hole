import { appleCatalogId, isMusicId, type Music } from './music.js';

const key = 'rabbit-hole-artist-matches-v1';
type Match = { apple: string; mb: string; expires: number };

function readMatches(): Match[] {
  try {
    const data = JSON.parse(localStorage.getItem(key) ?? '[]');
    return data.filter((row: Match) => row && row.expires > Date.now()
      && typeof row.mb === 'string' && isMusicId(row.mb) && !appleCatalogId(row.mb));
  } catch {
    return [];
  }
}

export function discoveryId(item: Music) {
  if (item.kind !== 'artist' || !appleCatalogId(item.id)) return item.id;
  return readMatches().find(row => row.apple === item.id)?.mb ?? item.id;
}

export function saveArtistMatch(item: Music, mb?: string) {
  if (item.kind !== 'artist' || !appleCatalogId(item.id) || !mb || !isMusicId(mb) || appleCatalogId(mb)) return;
  const rows = readMatches().filter(row => row.apple !== item.id);
  rows.unshift({ apple: item.id, mb, expires: Date.now() + 30 * 86400000 });
  try {
    localStorage.setItem(key, JSON.stringify(rows.slice(0, 128)));
  } catch {
    // Discovery also works with storage disabled.
  }
}
