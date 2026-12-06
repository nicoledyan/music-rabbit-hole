export type Kind = 'artist' | 'recording';
export type Music = {
  id: string;
  kind: Kind;
  title: string;
  subtitle?: string;
  artistId?: string;
};
export type Pick = Music & { listeners: number | null; reason: string; deepCut: boolean };
export type Branch = { picks: Pick[]; alternates?: Pick[]; note?: string; canRefine?: boolean };
export type Refinement = { ids: string[] };
export type Service = 'Spotify' | 'Apple Music' | 'YouTube' | 'SoundCloud';
export type Links = Partial<Record<Service, string>>;

const trailId = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
export const shareTrailLimit = 24;

export function trailFromHash(hash: string): Music[] {
  const encoded = new URLSearchParams(hash.slice(1)).get('trail');
  if (!encoded || encoded.length > 12_000) return [];
  try {
    const rows: unknown = JSON.parse(encoded);
    if (!Array.isArray(rows) || rows.length > shareTrailLimit) return [];
    const trail: Music[] = [];
    for (const row of rows) {
      if (!Array.isArray(row)) return [];
      const [kind, id, title, subtitle, artistId] = row;
      if ((kind !== 'artist' && kind !== 'recording') || typeof id !== 'string' || !trailId.test(id)
        || typeof title !== 'string' || !title.trim() || title.length > 200
        || (subtitle !== undefined && subtitle !== null && (typeof subtitle !== 'string' || subtitle.length > 200))
        || (artistId !== undefined && artistId !== null && (typeof artistId !== 'string' || !trailId.test(artistId)))) return [];
      trail.push({ kind, id, title, subtitle: subtitle ?? undefined, artistId: artistId ?? undefined });
    }
    return trail;
  } catch {
    return [];
  }
}

export function urlForTrail(path: string, trail: Music[]): string {
  const url = new URL(path);
  url.search = '';
  url.hash = new URLSearchParams({
    trail: JSON.stringify(trail.slice(-shareTrailLimit).map(({ kind, id, title, subtitle, artistId }) =>
      [kind, id, title.slice(0, 200), subtitle?.slice(0, 200), artistId],
    )),
  }).toString();
  return url.href;
}
