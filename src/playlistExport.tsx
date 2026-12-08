import { PlatformIcon } from './platformIcon';
import { useRef, useState } from 'react';
import type { SavedTrack } from './playlist';
import { Icon } from './icon';
import { trackLink } from './trackLinks';

const spotifyImporter = 'https://www.tunemymusic.com/transfer/freetext-to-spotify';

export function appleTrackId(link: unknown) {
  const url = trackLink('Apple Music', link);
  if (!url) return;
  return url.pathname.split('/')[2] === 'song'
    ? url.pathname.split('/').filter(Boolean).at(-1)
    : url.searchParams.get('i') ?? undefined;
}

export function serializeTracklist(saved: SavedTrack[]) {
  return saved.map(({ track }) => [track.subtitle, track.title].filter(Boolean).join(' - ')
    .replace(/\s+/g, ' ').trim()).join('\n');
}

type Player = { authorize(): Promise<string> };
type MusicKit = {
  configure(settings: { developerToken: string; app: { name: string; build: string } }): Promise<Player>;
};
type Destination = { id: string; name: string; dateAdded?: string };
type ExportResult = { available?: string[]; count?: number; skipped?: number; destinations?: Destination[] };

async function appleRequest<T>(query = '', options?: RequestInit): Promise<T> {
  const response = await fetch('/api/playlist' + query, options);
  const payload = await response.json();
  if (!response.ok) {
    const error = new Error(payload.error ?? 'Apple Music export is unavailable.');
    if (response.status === 401) error.name = 'AppleMusicAuthorizationError';
    throw error;
  }
  return payload;
}

let player: Promise<Player> | undefined;
function prepareApple() {
  player ??= (async () => {
    const { token } = await appleRequest<{ token: string }>('?apple-token');
    const sdk = window as Window & { MusicKit?: MusicKit };
    if (!sdk.MusicKit) {
      await new Promise<void>((resolve, reject) => {
        const script = document.createElement('script');
        const ready = () => { clearTimeout(timer); resolve(); };
        const fail = () => {
          clearTimeout(timer);
          document.removeEventListener('musickitloaded', ready);
          script.remove();
          reject(new Error('Couldn’t load Apple Music. Try again.'));
        };
        const timer = window.setTimeout(fail, 15_000);
        document.addEventListener('musickitloaded', ready, { once: true });
        script.onerror = fail;
        script.src = 'https://js-cdn.music.apple.com/musickit/v3/musickit.js';
        document.head.append(script);
      });
    }
    if (!sdk.MusicKit) throw new Error('Couldn’t load Apple Music. Try again.');
    return sdk.MusicKit.configure({ developerToken: token, app: { name: 'Music Rabbit Hole', build: '1.0' } });
  })().catch(error => { player = undefined; throw error; });
  return player;
}

export function PlaylistExport({ saved, resolveLinks }: {
  saved: SavedTrack[];
  resolveLinks: (track: SavedTrack['track']) => Promise<SavedTrack['links']>;
}) {
  const [mode, setMode] = useState<'apple' | 'spotify'>();
  const [name, setName] = useState('Music Rabbit Hole');
  const [status, setStatus] = useState('');
  const [busy, setBusy] = useState(false);
  const [apple, setApple] = useState<Player>();
  const [matches, setMatches] = useState<string[]>([]);
  const [checked, setChecked] = useState(false);
  const [destinations, setDestinations] = useState<Destination[]>([]);
  const [savedCount, setSavedCount] = useState<number>();
  const [appended, setAppended] = useState<{ name: string; skipped: number }>();
  const done = savedCount !== undefined;
  const [spotifyLink, setSpotifyLink] = useState('');
  const [fallback, setFallback] = useState(false);
  const [manual, setManual] = useState(false);
  const userToken = useRef('');
  const locked = useRef(false);
  const tracklist = serializeTracklist(saved);
  const spotifyMatches = saved.filter(item => item.links?.Spotify).length;

  async function copy() {
    try {
      await navigator.clipboard.writeText(tracklist);
      setStatus('Copied. Paste your tracklist in the new tab.');
    } catch {
      setManual(true);
      setStatus('Select and copy the tracklist below.');
    }
  }

  function openSpotify() {
    if (locked.current) return;
    const tab = window.open('about:blank', '_blank');
    if (tab) tab.opener = null;
    setSpotifyLink('');
    void run(async () => {
      try {
        const response = await fetch('/api/playlist?spotify-import', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            tracks: saved.map(({ track }) => ({ title: track.title, artist: track.subtitle })),
          }),
        });
        const { url, error } = await response.json();
        if (!response.ok || !url) throw new Error(error);
        if (tab && !tab.closed) tab.location.replace(url);
        else setSpotifyLink(url);
      } catch {
        tab?.close();
        setFallback(true);
        setStatus('Couldn’t prefill the importer. You can copy your tracklist below.');
      }
    });
  }

  async function run(operation: () => Promise<void>) {
    if (locked.current) return;
    locked.current = true;
    setBusy(true);
    setStatus('');
    try {
      await operation();
    } catch (error) {
      if (error instanceof Error && error.name === 'AppleMusicAuthorizationError') {
        userToken.current = '';
        setChecked(false);
        setDestinations([]);
      }
      setStatus(error instanceof Error ? error.message : 'Apple Music is unavailable. Try again.');
    } finally {
      locked.current = false;
      setBusy(false);
    }
  }

  function send(action: 'check' | 'save' | 'find' | 'append', ids: string[], destination?: string) {
    return appleRequest<ExportResult>('', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Music-User-Token': userToken.current },
      body: JSON.stringify({ action, ids, name: name.trim(), destination }),
    });
  }

  async function connect() {
    if (!apple) return;
    try {
      userToken.current = await apple.authorize();
    } catch {
      throw new Error('Apple Music wasn’t connected. Try again when you’re ready.');
    }
    if (!userToken.current) throw new Error('Connect Apple Music to continue.');
    const ids: string[] = [];
    for (const item of saved) {
      const direct = appleTrackId(item.links?.['Apple Music']);
      if (direct) ids.push(direct);
      else {
        const links = await resolveLinks(item.track).catch(() => undefined);
        const resolved = appleTrackId(links?.['Apple Music']);
        if (resolved) ids.push(resolved);
      }
    }
    setMatches(ids.length ? (await send('check', ids)).available ?? [] : []);
    setChecked(true);
  }

  async function saveApple(destination?: Destination) {
    const result = await send(destination ? 'append' : 'save', matches, destination?.id);
    if (result.available) {
      setMatches(result.available);
      setStatus('Availability changed. Review the track count and try again.');
      return;
    }
    if (typeof result.count !== 'number') throw new Error('Check your Apple Music library before trying again.');
    if (destination) setAppended({ name: destination.name, skipped: result.skipped ?? 0 });
    setSavedCount(result.count);
    userToken.current = '';
  }

  return <section className="playlist-export" aria-label="Music app destination">
    <div className="playlist-export-actions">
      <button type="button" disabled={busy} aria-expanded={mode === 'apple'} onClick={() => {
        setMode('apple');
        if (!apple) void run(async () => setApple(await prepareApple()));
      }}><PlatformIcon service="Apple Music" decorative /> Apple Music</button>
      <button type="button" disabled={busy} aria-expanded={mode === 'spotify'} onClick={() => {
        setMode('spotify');
        setStatus('');
      }}><PlatformIcon service="Spotify" decorative /> Spotify</button>
    </div>
    {mode === 'apple' && <>
      {!checked && apple && <button type="button" disabled={busy} onClick={() => void run(connect)}>Connect Apple Music</button>}
      {checked && !done && <p>{matches.length} of {saved.length} tracks matched in your Apple Music region. Your full playlist stays here.</p>}
      {checked && !done && matches.length > 0 && <form onSubmit={event => {
        event.preventDefault();
        if (done || !name.trim()) return;
        void run(async () => {
          const result = await send('find', []);
          if (result.destinations?.length) setDestinations(result.destinations);
          else await saveApple();
        });
      }}>
        <label>Playlist name <input value={name} onChange={event => { setName(event.target.value); setDestinations([]); }} maxLength={100} required disabled={busy} /></label>
        {!destinations.length
          ? <button type="submit" disabled={busy || !name.trim()}>Save to Apple Music</button>
          : <div className="apple-destinations">
            <p>{destinations.length === 1 ? 'You already have a playlist with this name.' : 'Choose which playlist to add to.'}</p>
            {destinations.map((destination, index) => <button key={destination.id} type="button" disabled={busy}
              onClick={() => void run(() => saveApple(destination))}>
              Add to {destination.name}{destinations.length > 1 && ' · ' + (
                destination.dateAdded && Number.isFinite(Date.parse(destination.dateAdded))
                  ? new Date(destination.dateAdded).toLocaleDateString() + ' (#' + (index + 1) + ')'
                  : 'Playlist ' + (index + 1)
              )}
            </button>)}
            <button type="button" disabled={busy} onClick={() => void run(() => saveApple())}>Create a new playlist</button>
          </div>}
      </form>}
      {done && <p role="status">
        {appended ? savedCount === 0 ? 'These tracks are already in ' + appended.name + '.'
          : 'Added ' + savedCount + (savedCount === 1 ? ' track to ' : ' tracks to ') + appended.name + '.'
            + (appended.skipped ? ' Skipped ' + appended.skipped + ' already in the playlist.' : '')
          : 'Saved ' + savedCount + (savedCount === 1 ? ' track' : ' tracks') + ' to Apple Music.'}
      </p>}
      {busy && <p role="status">{checked ? 'Saving playlist…' : apple ? 'Checking Apple Music…' : 'Loading Apple Music…'}</p>}
    </>}
    {mode === 'spotify' && <>
      <p>{spotifyMatches} of {saved.length} tracks have a Spotify link.</p>
      <div className="playlist-export-actions">
        {spotifyLink
          ? <a className="spotify-export-action" href={spotifyLink} target="_blank" rel="noopener noreferrer">
            Open Spotify import <Icon type="external" />
          </a>
          : <button className="spotify-export-action" type="button" disabled={busy} onClick={openSpotify}>
            {busy ? 'Preparing playlist…' : 'Open prefilled import'} <Icon type="external" />
          </button>}
        {!fallback && <button type="button" onClick={() => setFallback(true)}>Copy option</button>}
        {fallback && <a href={spotifyImporter} target="_blank" rel="noopener noreferrer"
          onClick={() => void copy()}>Copy and open TuneMyMusic <Icon type="external" /></a>}
      </div>
      {manual && <textarea aria-label="Tracklist" readOnly value={tracklist} onFocus={event => event.currentTarget.select()} />}
    </>}
    <p role="status" hidden={!status}>{status}</p>
  </section>;
}
