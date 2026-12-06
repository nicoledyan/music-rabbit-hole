import { useEffect, useRef, useState } from 'react';
import type { Links, Music, Service } from './music';
import { Icon } from './icon';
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

export function SaveTrackButton({ track, saved, full, save }: {
  track: Music; saved: boolean; full: boolean; save: () => void;
}) {
  return <button type="button" className="save-track" aria-disabled={saved || full}
    aria-label={saved ? track.title + ' is in your playlist' : 'Add ' + track.title + ' to playlist'}
    onClick={() => { if (!saved && !full) save(); }}>
    <span key={saved ? 'check' : 'plus'} className={saved ? 'save-check' : undefined} aria-hidden="true">
      <Icon type={saved ? 'check' : 'plus'} />
    </span>
    {saved ? 'In playlist' : 'Add to playlist'}
  </button>;
}

export function PlaylistDialog({ view, saved, close, showPlaylist, loadArtist, loadLinks, save, updateLinks, remove, move }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const player = useRef<HTMLElement>(null);
  const [songs, setSongs] = useState<Music[] | null>(null);
  const [trackError, setTrackError] = useState(false);
  const [trackRetry, setTrackRetry] = useState(0);
  const [linkRetry, setLinkRetry] = useState(0);
  const [artistLinks, setArtistLinks] = useState<Links | null>(null);
  const [artistLinkError, setArtistLinkError] = useState(false);
  const [playing, setPlaying] = useState<Music | null>(view.kind === 'track' ? view.track : null);
  const [playLinks, setPlayLinks] = useState<Links | null>(null);
  const [playError, setPlayError] = useState(false);
  const [embed, setEmbed] = useState<{ service: Service; url: string } | null>(null);
  const [provider, setProvider] = useState<Service | ''>('');
  const [checking, setChecking] = useState(false);
  const [editing, setEditing] = useState(false);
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
      if (!controller.signal.aborted) {
        setSongs(result);
        setPlaying(result[0] ?? null);
      }
    }).catch(() => {
      if (!controller.signal.aborted) setTrackError(true);
    });
    return () => controller.abort();
  }, [artist, loadArtist, trackRetry]);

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
  }, [playing, loadLinks, updateLinks, linkRetry]);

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
    return <SaveTrackButton track={track} saved={saved.some(item => item.track.id === track.id)}
      full={saved.length >= playlistLimit}
      save={() => save(track, playing?.id === track.id ? playLinks ?? undefined : undefined)} />;
  }

  function selectTrack(track: Music) {
    if (playing?.id !== track.id) {
      setPlayLinks(null);
      setEmbed(null);
      setPlayError(false);
      setPlaying(track);
    }
    requestAnimationFrame(() => player.current?.focus());
  }

  function findArtistLinks() {
    if (!artist) return;
    setArtistLinkError(false);
    void loadLinks(artist).then(setArtistLinks).catch(() => setArtistLinkError(true));
  }

  const choices = services.flatMap(service => {
    const direct = playLinks?.[service];
    const url = direct && embedFor(service, direct);
    return url ? [{ service, url }] : [];
  });

  return <dialog className="playlist-dialog" ref={dialog} aria-labelledby="playlist-heading" onClose={close}>
    <header className="playlist-head">
      <div>
        <h2 id="playlist-heading">{artist?.title ?? (view.kind === 'track' ? 'Listen' : 'My playlist')}</h2>
        {view.kind === 'playlist' && saved.length > 0 && <p className="playlist-count-label">
          {saved.length} {saved.length === 1 ? 'track' : 'tracks'}
        </p>}
      </div>
      <div className="playlist-toolbar">
        {view.kind !== 'playlist' && <button className="playlist-quiet" type="button" onClick={showPlaylist}>
          My playlist {saved.length > 0 && <span>{saved.length}</span>}
        </button>}
        {view.kind === 'playlist' && saved.length > 0 && <button className="playlist-quiet" type="button"
          onClick={() => setEditing(value => !value)}>{editing ? 'Done' : 'Edit'}</button>}
        <form method="dialog"><button className="playlist-icon" aria-label="Close playlist"><Icon type="close" /></button></form>
      </div>
    </header>
    {artist && (trackError
      ? <p role="alert">Couldn’t load tracks. <button onClick={() => setTrackRetry(value => value + 1)}>Try again</button></p>
      : !songs ? <p role="status">Finding tracks…</p> : !songs.length && <p>No tracks found for this artist.</p>)}
    {playing && <section className="playlist-player" ref={player} tabIndex={-1} aria-label="Track player">
      <div className="playlist-head playlist-now-playing">
        <div><h3>{playing.title}</h3><p>{playing.subtitle}</p></div>
        {saveButton(playing)}
      </div>
      {embed && <iframe key={embed.url} title={embed.service + ' player for ' + playing.title}
        src={embed.url} allow="autoplay; encrypted-media; picture-in-picture" allowFullScreen
        referrerPolicy="strict-origin-when-cross-origin" />}
      {choices.length > 1 && <label className="playlist-provider">
        <select aria-label="Player" value={embed?.service ?? ''} onChange={event => {
          const selected = choices.find(choice => choice.service === event.target.value);
          if (selected) setEmbed(selected);
        }}>
          {choices.map(choice => <option key={choice.service}>{choice.service}</option>)}
        </select>
      </label>}
      {playError ? <p role="alert">Couldn’t load the player. <button onClick={() => setLinkRetry(value => value + 1)}>Try again</button></p>
        : !playLinks ? <p role="status">Finding a player…</p>
        : !Object.keys(playLinks).length ? <p>No listening link found.</p>
        : !choices.length && <p>This track can be opened using the listening links below.</p>}
      {!!Object.keys(playLinks ?? {}).length && <details className="playlist-direct">
        <summary>Music service links</summary>
        {services.map(service => playLinks?.[service] && <a key={service}
          href={playLinks[service]} target="_blank" rel="noopener noreferrer">{service} ↗</a>)}
      </details>}
    </section>}
    {!!songs?.length && artist && <>
      <h3 className="playlist-subheading">Tracks</h3>
      <ul className="playlist-tracks">{songs.map(track => <li key={track.id}>
        <span><strong>{track.title}</strong></span>
        <div>
          <button className="playlist-icon" onClick={() => selectTrack(track)} aria-label={'Listen to ' + track.title}
            aria-pressed={playing?.id === track.id}><Icon type="play" /></button>
          {playing?.id !== track.id && saveButton(track)}
        </div>
      </li>)}</ul>
    </>}
    {artist && <details className="playlist-direct" onToggle={event => {
      if (event.currentTarget.open && !artistLinks && !artistLinkError) findArtistLinks();
    }}>
      <summary>Artist profile links</summary>
      {artistLinkError ? <p role="status">Couldn’t load links. <button onClick={findArtistLinks}>Try again</button></p>
        : !artistLinks ? <p role="status">Checking links…</p>
        : !Object.keys(artistLinks).length ? <p>No direct artist links found.</p>
        : services.map(service => artistLinks[service] && <a key={service}
          href={artistLinks[service]} target="_blank" rel="noopener noreferrer">{service} ↗</a>)}
    </details>}
    {view.kind === 'playlist' && <>
      {saved.length === 0 ? <p className="playlist-empty"><Rabbit /> Save a track to start your playlist.</p> : <>
        {saved.length === playlistLimit && <p>Playlist is full.</p>}
        <ol className="playlist-tracks saved-tracks">{saved.map(({ track }, index) =>
          <li key={track.id} className={playing?.id === track.id ? 'track-selected' : undefined}>
            {editing ? <span className="saved-track-title"><strong>{track.title}</strong><small>{track.subtitle}</small></span>
              : <button className="saved-track-play" onClick={() => selectTrack(track)}
                aria-label={'Listen to ' + track.title} aria-pressed={playing?.id === track.id}>
                <span className="track-play-icon"><Icon type="play" /></span>
                <span className="saved-track-title"><strong>{track.title}</strong><small>{track.subtitle}</small></span>
              </button>}
            {editing && <div className="saved-track-tools">
              <button className="playlist-icon" onClick={() => move(track.id, -1)} disabled={index === 0} aria-label={'Move ' + track.title + ' up'}>
                <Icon type="up" />
              </button>
              <button className="playlist-icon" onClick={() => move(track.id, 1)} disabled={index === saved.length - 1} aria-label={'Move ' + track.title + ' down'}>
                <Icon type="down" />
              </button>
              <button className="playlist-quiet" onClick={() => { if (playing?.id === track.id) setPlaying(null); remove(track.id); }}
                aria-label={'Remove ' + track.title}>Remove</button>
            </div>}
          </li>,
        )}</ol>
        <details className="playlist-download">
          <summary>Download playlist</summary>
          <div className="playlist-export">
          <label>Platform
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
        </details>
      </>}
    </>}
  </dialog>;
}
