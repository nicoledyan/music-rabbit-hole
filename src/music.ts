export type Kind = 'artist' | 'recording';
export type Music = {
  id: string;
  kind: Kind;
  title: string;
  subtitle?: string;
  artistId?: string;
  links?: Links;
};
export type Pick = Music & { listeners: number | null; reason: string; deepCut: boolean };
export type Branch = { requestId?: string; resolvedArtistId?: string; picks: Pick[]; alternates?: Pick[]; note?: string; canRefine?: boolean };
export type Refinement = { ids: string[] };
export type Service = 'Spotify' | 'Apple Music' | 'YouTube' | 'SoundCloud';
export type Links = Partial<Record<Service, string>>;

const trailId = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const appleId = /^apple:([1-9]\d{0,19})$/;
export const appleCatalogId = (id: string) => appleId.exec(id)?.[1];
export const isMusicId = (id: string) => trailId.test(id) || appleId.test(id);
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
      if ((kind !== 'artist' && kind !== 'recording') || typeof id !== 'string' || !isMusicId(id)
        || typeof title !== 'string' || !title.trim() || title.length > 200
        || (subtitle !== undefined && subtitle !== null && (typeof subtitle !== 'string' || subtitle.length > 200))
        || (artistId !== undefined && artistId !== null && (typeof artistId !== 'string' || !isMusicId(artistId)))) return [];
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

export type TrailNode = { music: Music; parent: number };
const mapLimit = 64;

export function addTrail(nodes: TrailNode[], path: Music[]) {
  const next = [...nodes];
  let parent = -1;
  for (const music of path) {
    const edge = next.findIndex(node => node.parent === parent && node.music.id === music.id && node.music.kind === music.kind);
    if (edge >= 0) parent = edge;
    else {
      next.push({ parent, music });
      parent = next.length - 1;
    }
  }
  return next;
}

export function pathToNode(nodes: TrailNode[], index: number) {
  const path: Music[] = [];
  for (let current = index; current >= 0; current = nodes[current].parent) path.unshift(nodes[current].music);
  return path;
}

export function mapFromHash(hash: string): TrailNode[] {
  const encoded = new URLSearchParams(hash.slice(1)).get('map');
  if (!encoded || encoded.length > 16_000) return [];
  try {
    const rows: unknown = JSON.parse(encoded);
    if (!Array.isArray(rows) || rows.length > mapLimit) return [];
    const nodes: TrailNode[] = [];
    for (const row of rows) {
      if (!Array.isArray(row)) return [];
      const [parent, ...music] = row;
      if (!Number.isInteger(parent) || parent < -1 || parent >= nodes.length) return [];
      const [parsed] = trailFromHash('#' + new URLSearchParams({ trail: JSON.stringify([music]) }));
      if (!parsed) return [];
      nodes.push({ parent, music: parsed });
    }
    return nodes;
  } catch {
    return [];
  }
}

export function urlForMap(path: string, trail: Music[], nodes: TrailNode[]) {
  if (trail.length > shareTrailLimit) return;
  const url = new URL(urlForTrail(path, trail));
  const params = new URLSearchParams(url.hash.slice(1));
  const rows = nodes.map(({ parent, music }) =>
    [parent, music.kind, music.id, music.title.slice(0, 200), music.subtitle?.slice(0, 200), music.artistId]);
  const encoded = JSON.stringify(rows);
  if (rows.length > mapLimit || encoded.length > 16_000) return;
  params.set('map', encoded);
  url.hash = params.toString();
  return url.href;
}

export type ArtistArtwork = { url: string; source: string; credit: string; license: string };
