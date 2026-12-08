import { PlatformIcon } from './platformIcon';
import { flushSync } from 'react-dom';
import { SpotifyFrame } from './spotifyFrame';
import { YouTubeQueueFrame } from './youtubeQueue';
import { PlaylistExport } from './playlistExport';
import { Fragment, useEffect, useRef, useState } from 'react';
import type { Links, Music, Service } from './music';
import { Icon } from './icon';
import { Rabbit } from './rabbit';
import { cleanTrackLinks, embedFor, services } from './trackLinks';

import { playlistLimit, playlistShareUrl, type sharedPlaylistFromHash } from './playlistShare';

export { playlistLimit };

const storageKey = 'rabbit-hole-playlist-v1';
export type SavedTrack = { track: Music; links?: Links };
export type PlaylistView = { kind: 'playlist' } | { kind: 'artist'; artist: Music } | { kind: 'track'; track: Music }
  | NonNullable<ReturnType<typeof sharedPlaylistFromHash>>;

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
  saveCopy: (tracks: SavedTrack[]) => string;
  close: () => void;
  showPlaylist: () => void;
  rememberDiscovery: () => void;
  restoreDiscovery: () => void;
  discover: (track: Music) => void;
  loadArtist: (artist: Music, signal: AbortSignal) => Promise<Music[]>;
  loadLinks: (track: Music) => Promise<Links>;
  save: (track: Music, links?: Links) => void;
  updateLinks: (id: string, links: Links) => void;
  remove: (id: string) => void;
  clearPlaylist: () => void;
  move: (id: string, targetId: string) => void;
  restoreTrack: (item: SavedTrack, index: number) => boolean;
};

export function SaveTrackButton({ track, saved, full, save, unsave }: {
  track: Music; saved: boolean; full: boolean; save: () => void; unsave?: () => void;
}) {
  return <button type="button" className="save-track" data-save-track={track.id}
    aria-disabled={saved ? !unsave : full}
    aria-pressed={unsave ? saved : undefined}
    aria-label={unsave ? track.title + ' in playlist'
      : saved ? track.title + ' is in your playlist' : 'Add ' + track.title + ' to playlist'}
    title={saved && unsave ? 'Remove from playlist' : undefined}
    onClick={() => {
      if (saved) unsave?.();
      else if (!full) save();
    }}>
    <span key={saved ? 'check' : 'plus'} className={saved ? 'save-check' : undefined} aria-hidden="true">
      <Icon type={saved ? 'check' : 'plus'} />
    </span>
    {saved ? 'In playlist' : 'Add to playlist'}
  </button>;
}

function SavedTrackTitle({ track, links }: SavedTrack) {
  const available = services.filter(service => links?.[service]);
  return <span className="saved-track-title">
    <strong>{track.title}</strong>
    <small>{track.subtitle}</small>
    {available.length > 0 && <span className="saved-track-platforms">
      {available.map(service => <PlatformIcon key={service} service={service} />)}
    </span>}
  </span>;
}

export function PlaylistDialog({ view, saved: localSaved, saveCopy, openRequest, close, showPlaylist, rememberDiscovery, restoreDiscovery, discover, loadArtist, loadLinks, save, updateLinks, remove, move, restoreTrack, clearPlaylist }: Props) {
  const dialog = useRef<HTMLElement>(null);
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
  const [drag, setDrag] = useState<{ id: string; targetId: string } | null>(null);
  const dragPointer = useRef<number | null>(null);
  const [removed, setRemoved] = useState<{ item: SavedTrack; index: number } | null>(null);
  const [queueStatus, setQueueStatus] = useState('');
  const undoButton = useRef<HTMLButtonElement>(null);
  const [confirmClear, setConfirmClear] = useState(false);
  const clearButton = useRef<HTMLButtonElement>(null);
  const cancelClearButton = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (confirmClear) cancelClearButton.current?.focus();
  }, [confirmClear]);
  const [miniControls, setMiniControls] = useState(false);
  const [mini, setMini] = useState(false);
  const [exportOpen, setExportOpen] = useState(false);
  const exportButton = useRef<HTMLButtonElement>(null);
  const exportHeading = useRef<HTMLHeadingElement>(null);
  function toggleExport(open: boolean) {
    setConfirmClear(false);
    setExportOpen(open);
    const element = dialog.current;
    if (element) element.scrollTop = 0;
    requestAnimationFrame(() => (open ? exportHeading.current : exportButton.current)?.focus({ preventScroll: true }));
  }
  const ownQueue = view.kind === 'playlist';
  const shared = view.kind === 'shared' ? view : null;
  const isQueue = ownQueue || !!shared;
  const saved = shared?.tracks ?? localSaved;
  const [shareOpen, setShareOpen] = useState(false);
  const [shareName, setShareName] = useState('Music Rabbit Hole');
  const [shareLink, setShareLink] = useState('');
  const [shareStatus, setShareStatus] = useState('');
  const [copyToast, setCopyToast] = useState(0);

  useEffect(() => {
    if (!copyToast) return;
    const timeout = window.setTimeout(() => setCopyToast(0), 2600);
    return () => window.clearTimeout(timeout);
  }, [copyToast]);

  async function sharePlaylist() {
    const link = playlistShareUrl(window.location.href, shareName, saved);
    if (!link) {
      setShareLink('');
      setShareStatus('This playlist is too long for a share link.');
      return;
    }
    setShareLink('');
    try {
      await navigator.clipboard.writeText(link);
      setShareStatus('');
      setCopyToast(value => value + 1);
    } catch {
      setCopyToast(0);
      setShareLink(link);
      setShareStatus('Copy the link below.');
    }
  }
  const queueIndex = saved.findIndex(item => item.track.id === playing?.id);
  const preferredSource = useRef<Service | undefined>(undefined);
  const storedLinks = useRef<Links | undefined>(undefined);
  const artist = view.kind === 'artist' ? view.artist : null;

  useEffect(() => {
    if (dialog.current instanceof HTMLDialogElement && !dialog.current.open) dialog.current.showModal();
    if (isQueue) {
      setMini(false);
      setExportOpen(false);
      setShareOpen(false);
      setConfirmClear(false);
      setShareStatus('');
      requestAnimationFrame(() => {
        window.scrollTo({ top: 0, behavior: 'instant' });
        exportHeading.current?.focus({ preventScroll: true });
      });
    }
  }, [isQueue, openRequest]);

  function reopen() {
    rememberDiscovery();
    setMini(false);
    setExportOpen(false);
    requestAnimationFrame(() => {
      window.scrollTo({ top: 0, behavior: 'instant' });
      exportHeading.current?.focus({ preventScroll: true });
    });
  }

  function dismiss() {
    if (!isQueue || !embed) {
      close();
      return;
    }
    const element = dialog.current;
    if (!element) return;
    const from = element.getBoundingClientRect();
    flushSync(() => {
      setMiniControls(false);
      setConfirmClear(false);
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
    restoreDiscovery();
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

  function undoRemoval() {
    if (!removed) return;
    const { item, index } = removed;
    if (!restoreTrack(item, index)) {
      setQueueStatus('Unable to restore this track. Check if it is already saved or your playlist is full.');
      return;
    }
    setQueueStatus('Restored ' + item.track.title + '.');
    setRemoved(null);
    const id = CSS.escape(item.track.id);
    requestAnimationFrame(() => dialog.current?.querySelector<HTMLButtonElement>(
      '[data-queue-track="' + id + '"] .queue-remove',
    )?.focus({ preventScroll: true }));
  }

  function saveButton(track: Music) {
    return <SaveTrackButton track={track} saved={localSaved.some(item => item.track.id === track.id)}
      full={localSaved.length >= playlistLimit}
      unsave={() => remove(track.id)}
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

  const showingExport = ownQueue && exportOpen && !mini;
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

  const removalFeedback = <div className="queue-feedback">
    <p role="status">{queueStatus}</p>
    {removed && <button ref={undoButton} className="playlist-quiet" type="button" onClick={undoRemoval}>Undo</button>}
  </div>;

  const Surface = isQueue ? 'section' : 'dialog';
  const Content = isQueue ? Fragment : 'div';
  return <Surface className={isQueue ? 'playlist-dialog queue-dialog' + (mini
    ? ' queue-mini' + (embed?.service === 'YouTube' ? ' queue-mini-video' : '') : ' queue-page') : 'playlist-dialog'}
    ref={element => { dialog.current = element; }} aria-labelledby={mini ? undefined : "playlist-heading"}
    aria-label={mini ? "Mini-player" : undefined} onCancel={event => { event.preventDefault(); dismiss(); }}>
    {isQueue && !mini && <button type="button" className="playlist-quiet queue-back" onClick={dismiss}>
      <Icon type="arrow" /> Back to discovery
    </button>}
    <header className={isQueue ? 'playlist-head' : 'playlist-head listen-head'}>
      <div>
        <h2 id="playlist-heading" ref={exportHeading} tabIndex={-1}>
          {showingExport ? 'Send to Apple Music or Spotify' : shared?.name ?? artist?.title ?? (view.kind === 'track' ? 'Listen' : 'My playlist')}
        </h2>
      </div>
      <div className="playlist-toolbar">
        {!isQueue && <button className="playlist-quiet" type="button" onClick={showPlaylist}>
          My playlist
        </button>}
        {ownQueue && showingExport && <button ref={exportButton} className="playlist-quiet" type="button"
          onClick={() => toggleExport(false)}>Back to playlist</button>}
        {!isQueue && <button type="button" className="playlist-icon" aria-label="Close listen" onClick={dismiss}><Icon type="close" /></button>}
      </div>
    </header>
    <Content {...(isQueue ? {} : { className: 'listen-body' })}>
    {!mini && !showingExport && saved.length > 0 && isQueue && <div className="queue-actions">
      {ownQueue && <>
        <button className="queue-text-action" type="button" aria-expanded={shareOpen} aria-controls={shareOpen ? 'playlist-share' : undefined}
          onClick={() => { setShareOpen(value => !value); setShareLink(''); setShareStatus(''); setCopyToast(0); }}>
          <Icon type="share" /> Share playlist
        </button>
        <button className="queue-text-action" ref={exportButton} type="button" onClick={() => { setShareOpen(false); toggleExport(true); }}>
          <Icon type="send" /> Send to Apple Music or Spotify
        </button>
      </>}
      {shared && <button type="button" onClick={() => setShareStatus(saveCopy(shared.tracks))}>
        <Icon type="plus" /> Save a copy
      </button>}
      {!playing && <button className="queue-start" type="button" onClick={() => stepQueue(1)}>
        <Icon type="play" /> Play playlist
      </button>}
    </div>}
    {ownQueue && shareOpen && !mini && !showingExport && <form className="playlist-share" id="playlist-share"
      onSubmit={event => { event.preventDefault(); void sharePlaylist(); }}>
      <label htmlFor="playlist-share-name">Playlist name</label>
      <input id="playlist-share-name" aria-describedby="playlist-share-note" value={shareName} maxLength={80} required
        onChange={event => { setShareName(event.target.value); setShareLink(''); setShareStatus(''); setCopyToast(0); }} />
      <div className="playlist-copy-action">
        <button type="submit" disabled={!shareName.trim()}>Copy link</button>
        <div className="playlist-copy-toast-region" role="status">
          {copyToast > 0 && <span key={copyToast} className="playlist-copy-toast"><Icon type="check" /> Link copied</span>}
        </div>
      </div>
      <p id="playlist-share-note">Anyone with the link can open this copy.</p>
      <p className="playlist-copy-status" role="status">{shareStatus}</p>
      {shareLink && <input className="playlist-share-link" aria-label="Playlist share link" readOnly value={shareLink}
        onFocus={event => event.currentTarget.select()} />}
    </form>}
    {!mini && !showingExport && shared && <p className="playlist-share-status" role="status">{shareStatus}</p>}
    {artist && (trackError
      ? <p role="alert">Couldn’t load tracks. <button onClick={() => setTrackRetry(value => value + 1)}>Try again</button></p>
      : !songs ? <p className="playlist-loading" role="status"><Rabbit hopping /> Finding tracks…</p> : !songs.length && <p>No tracks found for this artist.</p>)}
    {ownQueue && saved.length > 0 && <div id="queue-export" hidden={!showingExport}>
      <PlaylistExport key={JSON.stringify(saved.map(item => item.track.id))} saved={saved}
        resolveLinks={async track => {
          const links = cleanTrackLinks(await loadLinks(track));
          updateLinks(track.id, links);
          return links;
        }} />
    </div>}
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
        : !Object.keys(playLinks).length ? <p>No listening link found. <button type="button" onClick={() => {
          setPlayLinks(null);
          setLinkRetry(value => value + 1);
        }}>Check again</button></p>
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
    {isQueue && !showingExport && <>
      {ownQueue && removalFeedback}
      {saved.length === 0 ? <p className="playlist-empty"><Rabbit /> Save a track to start your playlist.</p> : <>
        {ownQueue && saved.length === playlistLimit && <p>Playlist is full.</p>}
        <ol className="playlist-tracks saved-tracks" aria-label="Playlist tracks">{saved.map(({ track, links }, index) =>
          <li key={track.id} data-queue-track={track.id}
            className={playing?.id === track.id ? 'track-selected' : undefined}
            data-dragging={drag?.id === track.id || undefined}
            data-drop={drag?.targetId === track.id && drag.id !== track.id
              ? index > saved.findIndex(item => item.track.id === drag.id) ? 'after' : 'before' : undefined}>
            {ownQueue && saved.length > 1 && <button type="button" className="playlist-icon queue-grip"
              aria-label={'Reorder ' + track.title} aria-description="Drag or use the Up and Down arrow keys."
              title="Drag to reorder" onKeyDown={event => {
                if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return;
                event.preventDefault();
                const target = index + (event.key === 'ArrowUp' ? -1 : 1);
                if (!saved[target]) return;
                move(track.id, saved[target].track.id);
                setQueueStatus('Moved ' + track.title + ' to position ' + (target + 1) + '.');
              }}
              onPointerDown={event => {
                if (event.button !== 0 || dragPointer.current !== null) return;
                dragPointer.current = event.pointerId;
                event.currentTarget.setPointerCapture(event.pointerId);
                setDrag({ id: track.id, targetId: track.id });
              }}
              onPointerMove={event => {
                if (dragPointer.current !== event.pointerId) return;
                const targetId = document.elementFromPoint(event.clientX, event.clientY)
                  ?.closest<HTMLElement>('[data-queue-track]')?.dataset.queueTrack;
                setDrag({ id: track.id, targetId: targetId ?? track.id });
              }}
              onPointerUp={event => {
                if (dragPointer.current !== event.pointerId) return;
                const targetId = document.elementFromPoint(event.clientX, event.clientY)
                  ?.closest<HTMLElement>('[data-queue-track]')?.dataset.queueTrack;
                const target = saved.findIndex(item => item.track.id === targetId);
                if (target >= 0 && target !== index) {
                  move(track.id, saved[target].track.id);
                  setQueueStatus('Moved ' + track.title + ' to position ' + (target + 1) + '.');
                }
                dragPointer.current = null;
                setDrag(null);
              }}
              onLostPointerCapture={() => { dragPointer.current = null; setDrag(null); }}>
              <Icon type="grip" />
            </button>}
            <button type="button" className="saved-track-play" onClick={() => selectTrack(track)}
              aria-label={'Listen to ' + track.title} aria-current={playing?.id === track.id ? 'true' : undefined}
              aria-description={services.filter(service => links?.[service]).join(', ') || undefined}>
              <span className="track-play-icon" aria-hidden="true">
                {playing?.id === track.id ? <Icon type="headphones" /> : index + 1}
              </span>
              <SavedTrackTitle track={track} links={links} />
            </button>
            {ownQueue && <button className="playlist-icon queue-remove" type="button" title="Remove track"
              aria-label={'Remove ' + track.title} onClick={() => {
                if (playing?.id === track.id) { setPlaying(null); setEmbed(null); }
                setRemoved({ item: { track, links }, index });
                setQueueStatus('Removed ' + track.title + '.');
                remove(track.id);
                requestAnimationFrame(() => undoButton.current?.focus({ preventScroll: true }));
              }}><Icon type="trash" /></button>}
          </li>,
        )}</ol>
      </>}
      {ownQueue && !mini && saved.length > 0 && <div className="playlist-clear">
        {confirmClear ? <div role="group" aria-label="Confirm clear playlist">
          <p>Remove all tracks from My playlist?</p>
          <div className="playlist-clear-actions">
            <button ref={cancelClearButton} type="button" className="playlist-quiet" onClick={() => {
              setConfirmClear(false);
              requestAnimationFrame(() => clearButton.current?.focus());
            }}>Cancel</button>
            <button type="button" className="playlist-quiet playlist-clear-confirm" onClick={() => {
              clearPlaylist();
              setPlaying(null);
              setEmbed(null);
              setPlayLinks(null);
              storedLinks.current = undefined;
              setRemoved(null);
              setConfirmClear(false);
              setShareOpen(false);
              setShareLink('');
              setShareStatus('');
              setCopyToast(0);
              setQueueStatus('Playlist cleared.');
              requestAnimationFrame(() => exportHeading.current?.focus());
            }}>Remove all tracks</button>
          </div>
        </div> : <button ref={clearButton} type="button" className="playlist-quiet" onClick={() => setConfirmClear(true)}>
          <Icon type="trash" /> Clear playlist
        </button>}
      </div>}
    </>}
    </Content>
  </Surface>;
}
