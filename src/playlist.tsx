import { useEffect, useRef, useState } from 'react';
import type { Links, Music, Service } from './music';
import { Rabbit } from './rabbit';
import { cleanTrackLinks, embedFor, services } from './trackLinks';

const storageKey = 'rabbit-hole-playlist-v1';
export const playlistLimit = 100;
export type SavedTrack = { track: Music; links?: Links };
export type PlaylistView = { kind: 'playlist' } | { kind: 'artist'; artist: Music } | { kind: 'track'; track: Music };

export function readPlaylist(): SavedTrack[] {
  try {
    const stored: unknown = JSON.parse(localStorage.getItem(storageKey) ?? '[]');
    if (!Array.isArray(stored)) return [];
    const unique = new Map<string, SavedTrack>();
    for (const entry of stored.slice(0, playlistLimit)) {
      const track = entry?.track;
      if (track?.kind !== 'recording' || typeof track.title !== 'string' || !track.title
        || typeof track.id !== 'string' || !/^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i.test(track.id)) continue;
      unique.set(track.id, {
        track: { id: track.id, kind: 'recording', title: track.title, subtitle: typeof track.subtitle === 'string' ? track.subtitle : undefined },
        links: entry.links === undefined ? undefined : cleanTrackLinks(entry.links),
      });
    }
    return [...unique.values()];
  } catch {
    return [];
  }
}

export function storePlaylist(tracks: SavedTrack[]) {
  try {
    localStorage.setItem(storageKey, JSON.stringify(tracks));
    return true;
  } catch {
    return false;
  }
}

function downloadPlaylist(tracks: SavedTrack[], provider: Service | '') {
  const columns = provider ? [provider] : services;
  const rows = [
    ['Track', 'Artist', ...columns],
    ...tracks.map(({ track, links }) => [track.title, track.subtitle ?? '', ...columns.map(name => links?.[name] ?? '')]),
  ];
  const quote = (value: string) => '"' + (/^[\s]*[=+@-]|^[\t\r\n]/.test(value) ? "'" : '') + value.replaceAll('"', '""') + '"';
  const blob = new Blob([rows.map(row => row.map(quote).join(',')).join('\r\n')], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = provider ? 'rabbit-hole-' + provider.toLowerCase().replace(' ', '-') + '.csv' : 'rabbit-hole-playlist.csv';
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

type Props = {
  view: PlaylistView;
  saved: SavedTrack[];
  close: () => void;
  showPlaylist: () => void;
  loadArtist: (artist: Music, signal: AbortSignal) => Promise<Music[]>;
  loadLinks: (track: Music) => Promise<Links>;
  save: (track: Music, links?: Links) => void;
  updateLinks: (id: string, links: Links) => void;
  remove: (id: string) => void;
  move: (id: string, direction: number) => void;
};

export function PlaylistDialog({ view, saved, close, showPlaylist, loadArtist, loadLinks, save, updateLinks, remove, move }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [songs, setSongs] = useState<Music[] | null>(null);
  const [trackError, setTrackError] = useState(false);
  const [retry, setRetry] = useState(0);
  const [playing, setPlaying] = useState<Music | null>(view.kind === 'track' ? view.track : null);
  const [playLinks, setPlayLinks] = useState<Links | null>(null);
  const [playError, setPlayError] = useState(false);
  const [embed, setEmbed] = useState<{ service: Service; url: string } | null>(null);
  const [provider, setProvider] = useState<Service | ''>('');
  const [checking, setChecking] = useState(false);
  const [message, setMessage] = useState('');
  const active = useRef(true);
  const artist = view.kind === 'artist' ? view.artist : null;
  const matched = provider ? saved.filter(item => item.links?.[provider]) : saved;
  const pending = saved.filter(item => !item.links);
  const missing = provider ? saved.filter(item => item.links && !item.links[provider]) : [];

  useEffect(() => {
    active.current = true;
    dialog.current?.showModal();
    return () => { active.current = false; };
  }, []);

  useEffect(() => {
    if (!artist) return;
    const controller = new AbortController();
    setSongs(null);
    setTrackError(false);
    void loadArtist(artist, controller.signal).then(result => {
      if (!controller.signal.aborted) setSongs(result);
    }).catch(() => {
      if (!controller.signal.aborted) setTrackError(true);
    });
    return () => controller.abort();
  }, [artist, loadArtist, retry]);

  useEffect(() => {
    if (!playing) return;
    let current = true;
    setPlayLinks(null);
    setEmbed(null);
    setPlayError(false);
    void loadLinks(playing).then(result => {
      if (!current) return;
      const links = cleanTrackLinks(result);
      setPlayLinks(links);
      for (const service of services) {
        const direct = links[service];
        const url = direct && embedFor(service, direct);
        if (url) {
          setEmbed({ service, url });
          break;
        }
      }
      updateLinks(playing.id, links);
    }).catch(() => {
      if (current) setPlayError(true);
    });
    return () => { current = false; };
  }, [playing, loadLinks, updateLinks, retry]);

  async function checkPending() {
    setChecking(true);
    setMessage('');
    let failures = 0;
    for (const { track } of pending) {
      if (!active.current) return;
      try {
        updateLinks(track.id, cleanTrackLinks(await loadLinks(track)));
      } catch {
        failures++;
      }
    }
    if (!active.current) return;
    setChecking(false);
    if (failures) setMessage('Some links couldn’t be checked. Try again to finish.');
  }

  function saveButton(track: Music) {
    const alreadySaved = saved.some(item => item.track.id === track.id);
    return <button type="button" disabled={alreadySaved || saved.length >= playlistLimit}
      aria-label={(alreadySaved ? 'Saved ' : 'Save ') + track.title}
      onClick={() => save(track, playing?.id === track.id ? playLinks ?? undefined : undefined)}>
      {alreadySaved ? 'Saved' : 'Save track'}
    </button>;
  }

  return <dialog className="playlist-dialog" ref={dialog} aria-labelledby="playlist-heading" onClose={close}>
    <div className="playlist-head">
      <h2 id="playlist-heading">{artist ? artist.title : 'My playlist'}</h2>
      <form method="dialog"><button aria-label="Close playlist">Close</button></form>
    </div>
    {artist && <>
      <p>Choose a track to hear or save.</p>
      <button className="playlist-tab" type="button" onClick={showPlaylist}>My playlist ({saved.length})</button>
      {trackError ? <p role="alert">Couldn’t load tracks. <button onClick={() => setRetry(value => value + 1)}>Try again</button></p>
        : !songs ? <p role="status">Finding tracks…</p>
        : songs.length === 0 ? <p>No tracks found for this artist.</p>
        : <ul className="playlist-tracks">{songs.map(track => <li key={track.id}>
          <span><strong>{track.title}</strong><small>{track.subtitle}</small></span>
          <div><button onClick={() => setPlaying(track)} aria-label={'Play ' + track.title}>Play</button>{saveButton(track)}</div>
        </li>)}</ul>}
    </>}
    {playing && <section className="playlist-player" aria-label="Track player">
      <div className="playlist-head"><div><h3>{playing.title}</h3><p>{playing.subtitle}</p></div>
        <button onClick={() => setPlaying(null)} aria-label="Close player">Close player</button>
      </div>
      <div className="playlist-actions">
        {saveButton(playing)}
        {services.map(service => {
          const link = playLinks?.[service];
          if (!link) return null;
          const player = embedFor(service, link);
          return <span className="playlist-source" key={service}>
            {player && <button type="button" onClick={() => setEmbed({ service, url: player })}>Play on {service}</button>}
            <a href={link} target="_blank" rel="noopener noreferrer">Open in {service}</a>
          </span>;
        })}
      </div>
      {embed && <iframe key={embed.url} title={embed.service + ' player for ' + playing.title}
        src={embed.url} allow="autoplay; encrypted-media; picture-in-picture" allowFullScreen
        referrerPolicy="strict-origin-when-cross-origin" />}
      {playError ? <p role="alert">Couldn’t load links. <button onClick={() => setRetry(value => value + 1)}>Try again</button></p>
        : !playLinks ? <p role="status">Checking listening links…</p>
        : !Object.keys(playLinks).length && <p>No listening link found.</p>}
    </section>}
    {!artist && <>
      {saved.length === 0 ? <p className="playlist-empty"><Rabbit /> Save tracks as you explore. They’ll show up here.</p> : <>
        <p>Saved in this browser. {saved.length === playlistLimit && 'Playlist is full.'}</p>
        <ol className="playlist-tracks">{saved.map(({ track, links }, index) => <li key={track.id}>
          <span><strong>{track.title}</strong><small>{track.subtitle}</small>
            <small>{links ? Object.keys(links).join(' · ') || 'No listening link found' : 'Links not checked'}</small>
          </span>
          <div>
            <button onClick={() => setPlaying(track)} aria-label={'Play ' + track.title}>Play</button>
            <button onClick={() => move(track.id, -1)} disabled={index === 0} aria-label={'Move ' + track.title + ' up'}>↑</button>
            <button onClick={() => move(track.id, 1)} disabled={index === saved.length - 1} aria-label={'Move ' + track.title + ' down'}>↓</button>
            <button onClick={() => { if (playing?.id === track.id) setPlaying(null); remove(track.id); }}
              aria-label={'Remove ' + track.title}>Remove</button>
          </div>
        </li>)}</ol>
        <div className="playlist-export">
          <label>Download track list
            <select value={provider} onChange={event => setProvider(event.target.value as Service | '')}>
              <option value="">All platforms</option>
              {services.map(service => <option key={service}>{service}</option>)}
            </select>
          </label>
          {provider && <p role="status">{matched.length} of {saved.length} tracks have a {provider} link.</p>}
          {provider && missing.length > 0 && <details>
            <summary>{missing.length} without a {provider} link</summary>
            <ul>{missing.map(({ track, links }) => <li key={track.id}>{track.title}
              {services.map(service => links?.[service] && <a key={service} href={links[service]}
                target="_blank" rel="noopener noreferrer">{service}</a>)}
            </li>)}</ul>
          </details>}
          {pending.length > 0 && <button type="button" disabled={checking} onClick={() => void checkPending()}>
            {checking ? 'Checking links…' : 'Check links for ' + pending.length + ' tracks'}
          </button>}
          {message && <p role="status">{message}</p>}
          <button type="button" disabled={!matched.length} onClick={() => downloadPlaylist(matched, provider)}>Download CSV</button>
        </div>
      </>}
    </>}
  </dialog>;
}
