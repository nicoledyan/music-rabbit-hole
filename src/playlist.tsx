import { flushSync } from 'react-dom';
import { SpotifyFrame } from './spotifyFrame';
import { YouTubeQueueFrame } from './youtubeQueue';
import { PlaylistExport } from './playlistExport';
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
        track: { id: track.id, kind: 'recording', title: track.title, subtitle: typeof track.subtitle === 'string' ? track.subtitle : undefined,
          artistId: typeof track.artistId === 'string' && /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i.test(track.artistId)
            ? track.artistId : undefined },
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

type Props = {
  openRequest: number;
  view: PlaylistView;
  saved: SavedTrack[];
  close: () => void;
  showPlaylist: () => void;
  discover: (track: Music) => void;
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

const platformIcons: Record<Service, string> = {
  Spotify: 'M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20ZM7 15c3.4-1 6.7-.7 9.6 1a.8.8 0 0 1-.8 1.4c-2.5-1.5-5.4-1.8-8.4-.9a.8.8 0 0 1-.4-1.5Zm-.7-3.2c3.9-1.2 8.4-.8 11.6 1.2a.95.95 0 0 1-1 1.6c-2.8-1.7-6.6-2.1-10.1-1a.95.95 0 0 1-.5-1.8Zm-.5-3.5c4.5-1.3 9.7-.9 13.4 1.3a1.1 1.1 0 1 1-1.1 1.9C15 9.6 10.3 9.2 6.4 10.4a1.1 1.1 0 1 1-.6-2.1Z',
  'Apple Music': 'M3 7a4 4 0 0 1 4-4h10a4 4 0 0 1 4 4v10a4 4 0 0 1-4 4H7a4 4 0 0 1-4-4V7Zm13.5-.4-6 1.4v6.3c-1.5-.3-3.3.5-3.3 1.8 0 1 1 1.5 2.1 1.3 1.4-.2 2.3-1 2.3-2.2V10l3.8-.9v4.1c-1.5-.3-3.3.5-3.3 1.8 0 1 1 1.5 2.1 1.3 1.4-.2 2.3-1 2.3-2.2V6.6Z',
  SoundCloud: 'M2 12h1v4H2zm2-2h1v7H4zm2-1h1v8H6zm2-1h1v9H8zm2-1a5.5 5.5 0 0 1 8.6 4.4 2.9 2.9 0 1 1 .7 5.6H10Z',
  YouTube: 'M21.6 7.1a2.6 2.6 0 0 0-1.8-1.9C18 4.8 12 4.8 12 4.8s-6 0-7.8.4a2.6 2.6 0 0 0-1.8 1.9 27 27 0 0 0 0 9.8 2.6 2.6 0 0 0 1.8 1.9c1.8.4 7.8.4 7.8.4s6 0 7.8-.4a2.6 2.6 0 0 0 1.8-1.9 27 27 0 0 0 0-9.8ZM10 15.5v-7l6 3.5-6 3.5Z',
};

function SavedTrackTitle({ track, links }: SavedTrack) {
  const available = services.filter(service => links?.[service]);
  return <span className="saved-track-title">
    <strong>{track.title}</strong>
    <small>{track.subtitle}</small>
    {available.length > 0 && <span className="saved-track-platforms">
      {available.map(service => <svg key={service} viewBox="0 0 24 24" role="img" aria-label={service}>
        <title>{service}</title>
        <path fill="currentColor" fillRule="evenodd" d={platformIcons[service]} />
      </svg>)}
    </span>}
  </span>;
}

export function PlaylistDialog({ view, saved, openRequest, close, showPlaylist, discover, loadArtist, loadLinks, save, updateLinks, remove, move }: Props) {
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
  const [editing, setEditing] = useState(false);
  const [miniControls, setMiniControls] = useState(false);
  const [mini, setMini] = useState(false);
  const [exportOpen, setExportOpen] = useState(false);
  const exportButton = useRef<HTMLButtonElement>(null);
  const exportHeading = useRef<HTMLHeadingElement>(null);
  function toggleExport(open: boolean) {
    setExportOpen(open);
    const element = dialog.current;
    if (element) element.scrollTop = 0;
    requestAnimationFrame(() => (open ? exportHeading.current : exportButton.current)?.focus({ preventScroll: true }));
  }
  const isQueue = view.kind === 'playlist';
  const queueIndex = saved.findIndex(item => item.track.id === playing?.id);
  const preferredSource = useRef<Service | undefined>(undefined);
  const storedLinks = useRef<Links | undefined>(undefined);
  const artist = view.kind === 'artist' ? view.artist : null;

  function reopen() {
    const element = dialog.current;
    if (element?.open) element.close();
    element?.showModal();
    setMini(false);
    setExportOpen(false);
  }

  useEffect(reopen, [openRequest]);

  function dismiss() {
    if (!isQueue || !embed) {
      close();
      return;
    }
    const element = dialog.current;
    if (!element) return;
    const from = element.getBoundingClientRect();
    element.close();
    element.show();
    flushSync(() => {
      setMiniControls(false);
      setMini(true);
      setExportOpen(false);
    });
    if (!window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      const to = element.getBoundingClientRect();
      element.animate([
        { transform: 'translate(' + (from.left + from.width / 2 - to.left - to.width / 2) + 'px, '
          + (from.top + from.height / 2 - to.top - to.height / 2) + 'px) scale(1.15)', opacity: 0.7 },
        { transform: 'none', opacity: 1 },
      ], { duration: 325, easing: 'cubic-bezier(0.23, 1, 0.32, 1)' });
    }
    element.querySelector<HTMLButtonElement>('.mini-expand')?.focus({ preventScroll: true });
  }

  useEffect(() => {
    if (view.kind === 'track') {
      storedLinks.current = undefined;
      setPlaying(view.track);
    }
  }, [view]);

  useEffect(() => {
    if (!artist) return;
    const controller = new AbortController();
    setSongs(null);
    setTrackError(false);
    void loadArtist(artist, controller.signal).then(result => {
      if (!controller.signal.aborted) {
        setSongs(result);
        storedLinks.current = undefined;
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
    function showLinks(links: Links) {
      setPlayLinks(links);
      const preferred = preferredSource.current;
      const order = preferred ? [preferred, ...services.filter(service => service !== preferred)] : services;
      for (const service of order) {
        const direct = links[service];
        const url = direct && embedFor(service, direct);
        if (url) {
          setEmbed({ service, url });
          break;
        }
      }
    }
    const known = storedLinks.current;
    if (known) showLinks(known);
    else {
      setPlayLinks(null);
      setEmbed(null);
    }
    setPlayError(false);
    if (!Object.keys(known ?? {}).length) void loadLinks(playing).then(result => {
      if (!current) return;
      const links = cleanTrackLinks(result);
      showLinks(links);
      updateLinks(playing.id, links);
    }).catch(() => {
      if (current) setPlayError(true);
    });
    return () => { current = false; };
  }, [playing, loadLinks, updateLinks, linkRetry]);

  function saveButton(track: Music) {
    return <SaveTrackButton track={track} saved={saved.some(item => item.track.id === track.id)}
      full={saved.length >= playlistLimit}
      save={() => save(track, playing?.id === track.id ? playLinks ?? undefined : undefined)} />;
  }

  function selectTrack(track: Music, focus = true) {
    if (playing?.id !== track.id) {
      storedLinks.current = saved.find(item => item.track.id === track.id)?.links;
      setPlayLinks(null);
      setEmbed(null);
      setPlayError(false);
      setPlaying(track);
    }
    if (focus) requestAnimationFrame(() => player.current?.focus());
  }

  function findArtistLinks() {
    if (!artist) return;
    setArtistLinkError(false);
    void loadLinks(artist).then(setArtistLinks).catch(() => setArtistLinkError(true));
  }

  function stepQueue(offset: number, focus = true) {
    const item = saved[queueIndex + offset];
    if (item) {
      preferredSource.current = embed?.service;
      selectTrack(item.track, focus);
    }
  }

  const showingExport = isQueue && exportOpen && !mini;
  const compactSource = (showingExport || (mini && !miniControls)) && embed?.service !== 'YouTube';

  const controls = <div className="queue-controls" aria-label="Queue navigation" role="group">
    <button className="playlist-icon" type="button" aria-label="Previous track" disabled={queueIndex <= 0}
      onClick={() => stepQueue(-1)}><Icon type="previous" /></button>
    <button className="playlist-icon" type="button" aria-label="Next track"
      disabled={queueIndex < 0 || queueIndex === saved.length - 1} onClick={() => stepQueue(1)}><Icon type="next" /></button>
  </div>;

  const choices = services.flatMap(service => {
    const direct = playLinks?.[service];
    const url = direct && embedFor(service, direct);
    return url ? [{ service, url }] : [];
  });

  return <dialog className={isQueue ? 'playlist-dialog queue-dialog' + (mini ? ' queue-mini' + (embed?.service === 'YouTube' ? ' queue-mini-video' : '') : '') : 'playlist-dialog'}
    ref={dialog} aria-labelledby={mini ? undefined : "playlist-heading"} aria-label={mini ? "Mini-player" : undefined} onCancel={event => { event.preventDefault(); if (showingExport) toggleExport(false); else dismiss(); }}>
    <header className="playlist-head">
      <div>
        <h2 id="playlist-heading" ref={exportHeading} tabIndex={-1}>
          {showingExport ? 'Export playlist' : artist?.title ?? (view.kind === 'track' ? 'Listen' : 'My playlist')}
        </h2>
        {view.kind === 'playlist' && saved.length > 0 && <p className="playlist-count-label">
          {saved.length} {saved.length === 1 ? 'track' : 'tracks'}
        </p>}
      </div>
      <div className="playlist-toolbar">
        {view.kind !== 'playlist' && <button className="playlist-quiet" type="button" onClick={showPlaylist}>
          My playlist {saved.length > 0 && <span>{saved.length}</span>}
        </button>}
        {view.kind === 'playlist' && !showingExport && saved.length > 0 && <button className="playlist-quiet" type="button"
          onClick={() => setEditing(value => !value)}>{editing ? 'Done' : 'Edit'}</button>}
        {isQueue && saved.length > 0 && <button ref={exportButton} className="playlist-quiet" type="button"
          onClick={() => toggleExport(!showingExport)}>
          {showingExport ? 'Back to queue' : 'Export'}
        </button>}
        <button type="button" className="playlist-icon" aria-label="Close playlist" onClick={dismiss}><Icon type="close" /></button>
      </div>
    </header>
    {artist && (trackError
      ? <p role="alert">Couldn’t load tracks. <button onClick={() => setTrackRetry(value => value + 1)}>Try again</button></p>
      : !songs ? <p className="playlist-loading" role="status"><Rabbit hopping /> Finding tracks…</p> : !songs.length && <p>No tracks found for this artist.</p>)}
    {isQueue && saved.length > 0 && <div id="queue-export" hidden={!showingExport}>
      <PlaylistExport key={JSON.stringify(saved.map(item => item.track.id))} saved={saved}
        resolveLinks={async track => {
          const links = cleanTrackLinks(await loadLinks(track));
          updateLinks(track.id, links);
          return links;
        }} />
    </div>}
    {isQueue && saved.length > 0 && !playing && !showingExport && <section className="queue-deck">
      <span className="queue-record" aria-hidden="true" />
      <div className="queue-track"><strong>{saved[0].track.title}</strong><p>{saved[0].track.subtitle}</p></div>
      <button className="queue-start" type="button" onClick={() => stepQueue(1)}>
        <Icon type="play" /> Play first track
      </button>
    </section>}
    {playing && <section className={isQueue ? 'playlist-player queue-deck queue-deck-active' : 'playlist-player'} ref={player}
      hidden={showingExport && embed?.service !== 'YouTube'} tabIndex={-1} aria-label="Track player">
      <div className="playlist-head playlist-now-playing">
        <div className={isQueue ? 'queue-track' : undefined}>
          <h3>{playing.title}</h3><p>{mini && embed?.service === 'YouTube' ? 'YouTube video' : playing.subtitle}</p>
        </div>
        {isQueue ? controls : saveButton(playing)}
        {isQueue && <div className="mini-actions">
          {embed && embed.service !== 'YouTube' && <button type="button" className="playlist-icon"
            aria-label={miniControls ? 'Hide playback controls' : 'Show playback controls'}
            aria-expanded={miniControls} aria-controls="queue-provider-player"
            onClick={() => setMiniControls(value => !value)}><Icon type="headphones" /></button>}
          <button type="button" className="playlist-quiet mini-expand" onClick={reopen}>Open queue</button>
          <button type="button" className="playlist-icon" onClick={close} aria-label="Stop playback"><Icon type="close" /></button>
        </div>}
      </div>
      {embed && <div id="queue-provider-player" className={compactSource ? 'provider-collapsed' : undefined}
        inert={compactSource}>
        {isQueue && embed.service === 'YouTube'
          ? <YouTubeQueueFrame key={embed.url} url={embed.url} title={'YouTube player for ' + playing.title}
            onEnded={() => stepQueue(1, false)} />
          : isQueue && embed.service === 'Spotify'
          ? <SpotifyFrame key={embed.url} url={embed.url} title={'Spotify player for ' + playing.title} />
          : <iframe key={embed.url} title={embed.service + ' player for ' + playing.title}
            src={isQueue && embed.service === 'SoundCloud' ? embed.url.replace('auto_play=false', 'auto_play=true') : embed.url}
            allow="autoplay; encrypted-media; picture-in-picture" allowFullScreen
            referrerPolicy="strict-origin-when-cross-origin" />}
      </div>}
      {!mini && <button type="button" className="playlist-quiet track-discover" onClick={() => discover(playing)}>
        More like this track <Icon type="arrow" />
      </button>}
      {isQueue && !mini && embed?.service === 'Apple Music' && <p className="queue-player-hint">Press play in Apple Music to start.</p>}
      {playError ? <p role="alert">Couldn’t find a listening link right now. <button onClick={() => setLinkRetry(value => value + 1)}>Try again</button></p>
        : !playLinks ? <p className="playlist-loading" role="status"><Rabbit hopping /> Finding a player…</p>
        : !Object.keys(playLinks).length ? <p>No listening link found.</p>
        : !choices.length && <p>This track can be opened using the listening links below.</p>}
      {!!Object.keys(playLinks ?? {}).length && <details className="playlist-direct">
        <summary>Sources{embed && <small>{embed.service}</small>}</summary>
{choices.length > 1 && <div className="queue-sources" role="group" aria-label="Playback source">
        {choices.map(choice => <button key={choice.service} type="button" className="playlist-quiet"
          aria-pressed={embed?.service === choice.service} onClick={() => setEmbed(choice)}>{choice.service}</button>)}
      </div>}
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
    {view.kind === 'playlist' && !showingExport && <>
      {saved.length === 0 ? <p className="playlist-empty"><Rabbit /> Save a track to start your playlist.</p> : <>
        {saved.length === playlistLimit && <p>Playlist is full.</p>}
        <h3 className="queue-heading" id="saved-queue-title">Queue</h3>
        <ol className="playlist-tracks saved-tracks" aria-labelledby="saved-queue-title">{saved.map(({ track, links }, index) =>
          <li key={track.id} className={playing?.id === track.id ? 'track-selected' : undefined}>
            {editing ? <SavedTrackTitle track={track} links={links} />
              : <button className="saved-track-play" onClick={() => selectTrack(track)}
                aria-label={'Listen to ' + track.title} aria-current={playing?.id === track.id ? 'true' : undefined}
                aria-description={services.filter(service => links?.[service]).join(', ') || undefined}>
                <span className="track-play-icon" aria-hidden="true">
                  {playing?.id === track.id ? <Icon type="headphones" /> : index + 1}
                </span>
                <SavedTrackTitle track={track} links={links} />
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
      </>}
    </>}
  </dialog>;
}
