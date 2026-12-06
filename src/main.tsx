import { useCallback, useEffect, useRef, useState, type FormEvent, type MouseEvent } from 'react';
import { createRoot } from 'react-dom/client';
import { flushSync } from 'react-dom';
import '@fontsource/barlow-condensed/latin-700.css';
import '@fontsource/barlow-condensed/latin-800.css';
import '@fontsource/instrument-sans/latin-400.css';
import '@fontsource/instrument-sans/latin-600.css';
import './style.css';
import { Rabbit } from './rabbit';
import { cleanTrackLinks } from './trackLinks';
import { PlaylistDialog, playlistLimit, readPlaylist, storePlaylist, type PlaylistView, type SavedTrack } from './playlist';
import { shareTrailLimit, trailFromHash, urlForTrail, type Branch, type Kind, type Links, type Music, type Pick, type Refinement } from './music';

async function api<T>(params: Record<string, string>, signal?: AbortSignal, method = 'GET'): Promise<T> {
  const response = await fetch('/api/music?' + new URLSearchParams(params), { signal, method });
  const data = await response.json();
  if (!response.ok) throw Object.assign(new Error(data.error || 'Something went wrong. Try again.'), { status: response.status });
  return data as T;
}

function Icon({ type }: { type: 'arrow' | 'external' | 'search' | 'headphones' | 'shuffle' }) {
  const paths = {
    arrow: 'M4 10h12m-5-5 5 5-5 5',
    external: 'M6 14 14 6M6 6h8v8',
    search: 'M14 14l4 4M15 8.5A6.5 6.5 0 1 1 2 8.5a6.5 6.5 0 0 1 13 0Z',
    shuffle: 'M3 5h2c4 0 6 10 10 10h2m-3-3 3 3-3 3M3 15h2c1.4 0 2.7-1.5 3.8-3.5m2.5-3C12.5 6.5 13.5 5 15 5h2m-3-3 3 3-3 3',
    headphones: 'M3 11v-1a7 7 0 0 1 14 0v1M3 11h3v6H4a1 1 0 0 1-1-1Zm14 0h-3v6h2a1 1 0 0 0 1-1Z',
  };
  return <svg width="18" height="18" viewBox="0 0 20 20" fill="none" aria-hidden="true">
    <path d={paths[type]} stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
  </svg>;
}

const listeningLinks = new Map<string, Promise<Links>>();

function getListeningLinks(music: Music) {
  const key = music.kind + ':' + music.id;
  const cached = listeningLinks.get(key);
  if (cached) return cached;
  const oldest = listeningLinks.keys().next().value;
  if (listeningLinks.size >= 100 && oldest !== undefined) listeningLinks.delete(oldest);
  const params = { action: 'links', kind: music.kind, id: music.id,
    ...(music.kind === 'recording' && music.subtitle ? { title: music.title, artist: music.subtitle } : {}),
  };
  const request = api<Links>(params).catch(async error => {
    if (![429, 502, 503, 504].includes(error.status) && !(error instanceof TypeError)) throw error;
    await new Promise(resolve => window.setTimeout(resolve, 1400));
    return api<Links>(params);
  }).catch(error => {
    if (listeningLinks.get(key) === request) listeningLinks.delete(key);
    throw error;
  });
  listeningLinks.set(key, request);
  return request;
}

function loadArtistTracks(artist: Music, signal: AbortSignal) {
  return api<Music[]>({ action: 'tracks', kind: 'artist', id: artist.id }, signal);
}

function Listening({ music, chooseTrack }: { music: Music; chooseTrack?: () => void }) {
  const [direct, setDirect] = useState<Links>({});
  const [opened, setOpened] = useState(false);
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading');
  const inspected = useRef(false);
  const menu = useRef<HTMLDetailsElement>(null);

  function show(open: boolean) {
    setOpened(open);
    if (open) loadLinks();
  }

  function loadLinks() {
    if (inspected.current) return;
    inspected.current = true;
    setStatus('loading');
    void getListeningLinks(music).then(links => {
      setDirect(links);
      setStatus('ready');
    }).catch(() => {
      inspected.current = false;
      setStatus('error');
    });
  }

  useEffect(() => {
    if (!opened) return;
    function outside(event: PointerEvent) {
      if (menu.current && event.target instanceof Node && !menu.current.contains(event.target)) {
        menu.current.open = false;
      }
    }
    document.addEventListener('pointerdown', outside);
    return () => document.removeEventListener('pointerdown', outside);
  }, [opened]);

  return <details className="listen" ref={menu} onToggle={event => show(event.currentTarget.open)}
    onKeyDown={event => {
      if (event.key === 'Escape' && event.currentTarget.open) {
        event.currentTarget.open = false;
        event.currentTarget.querySelector('summary')?.focus();
      }
    }}>
    <summary aria-label={'Listen to ' + music.title}><Icon type="headphones" /> Listen</summary>
    <div className="listen-menu">
      {chooseTrack && <button type="button" onClick={() => {
        if (menu.current) menu.current.open = false;
        chooseTrack();
      }}>Choose a track</button>}
      {Object.entries(direct).map(([label, url]) =>
        <a key={label} href={url} target="_blank" rel="noopener noreferrer">
          <span>Open in {label}</span><Icon type="external" />
        </a>
      )}
      {status === 'loading' && <p role="status">Checking direct links…</p>}
      {status === 'error' && <>
        <p role="status">Couldn’t load links.</p>
        <button type="button" onClick={loadLinks}>Try again</button>
      </>}
      {status === 'ready' && !Object.keys(direct).length && <p role="status">No direct listening links found.</p>}
    </div>
  </details>;
}

function RecordGrooves() {
  const art = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const record = art.current;
    const sleeve = record?.parentElement;
    if (!record || !sleeve) return;

    const target = record;
    const bounds = sleeve;
    const motion = matchMedia('(any-pointer: fine) and (prefers-reduced-motion: no-preference)');
    let frame = 0;
    let pointerX = 0;
    let pointerY = 0;

    function reset() {
      cancelAnimationFrame(frame);
      frame = 0;
      target.style.removeProperty('--record-x');
      target.style.removeProperty('--record-y');
    }

    function move(event: PointerEvent) {
      if (!motion.matches || event.pointerType !== 'mouse') return;
      pointerX = event.clientX;
      pointerY = event.clientY;
      if (frame) return;
      frame = requestAnimationFrame(() => {
        frame = 0;
        const { left, top, width, height } = bounds.getBoundingClientRect();
        const x = Math.max(-1, Math.min(1, (pointerX - left) / width * 2 - 1));
        const y = Math.max(-1, Math.min(1, (pointerY - top) / height * 2 - 1));
        target.style.setProperty('--record-x', x * 14 + 'px');
        target.style.setProperty('--record-y', y * 10 + 'px');
      });
    }

    sleeve.addEventListener('pointermove', move, { passive: true });
    sleeve.addEventListener('pointerleave', reset);
    motion.addEventListener('change', reset);
    return () => {
      sleeve.removeEventListener('pointermove', move);
      sleeve.removeEventListener('pointerleave', reset);
      motion.removeEventListener('change', reset);
      reset();
    };
  }, []);

  return <div className="record" ref={art} aria-hidden="true">
    <i /><i /><i /><i /><i /><i />
    <div className="record-label" />
  </div>;
}

function pickArtistKey(music: Music) {
  return music.artistId ?? (music.kind === 'artist' ? music.id : (music.subtitle?.trim().toLowerCase() || music.id));
}

function orderPicks(primary: Pick[], available: Pick[], rankedIds: string[] | undefined, pageSize: number) {
  const eligible = available.filter(pick => pick.deepCut || primary.includes(pick));
  if (!rankedIds) return eligible.slice(0, pageSize);
  const preferred = rankedIds.flatMap(id => {
    const pick = available.find(item => item.id === id && item.deepCut);
    return pick ? [pick] : [];
  });
  const established = primary.filter(pick => !pick.deepCut);
  const deep = [...new Set([...preferred, ...available.filter(pick => pick.deepCut)])].slice(0, 3);
  const ranked = [established[0], deep[0], deep[1], established[1], deep[2]].filter(pick => pick !== undefined);
  return [...new Set([...ranked, ...preferred, ...eligible])].slice(0, pageSize);
}

function App() {
  const [saved, setSaved] = useState<SavedTrack[]>(readPlaylist);
  const [playlistView, setPlaylistView] = useState<PlaylistView | null>(null);
  const [playlistPersistent, setPlaylistPersistent] = useState(true);
  const [playlistNotice, setPlaylistNotice] = useState('');
  const playlistTrigger = useRef<HTMLButtonElement>(null);
  const playlistOpener = useRef<HTMLElement | null>(null);
  const updatePlaylistLinks = useCallback((id: string, links: Links) => {
    setSaved(previous => {
      const existing = previous.find(item => item.track.id === id);
      if (!existing || JSON.stringify(existing.links) === JSON.stringify(links)) return previous;
      return previous.map(item => item.track.id === id ? { ...item, links } : item);
    });
  }, []);

  useEffect(() => {
    setPlaylistPersistent(storePlaylist(saved));
  }, [saved]);

  function openPlaylist(next: PlaylistView) {
    if (!playlistView) playlistOpener.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setPlaylistView(next);
  }

  function saveTrack(track: Music, links?: Links) {
    if (saved.some(item => item.track.id === track.id) || saved.length >= playlistLimit) return;
    setSaved(previous => previous.some(item => item.track.id === track.id) || previous.length >= playlistLimit
      ? previous : [...previous, { track, links }]);
    setPlaylistNotice('Saved ' + track.title + ' to your playlist.');
    if (links === undefined) void getListeningLinks(track).then(result =>
      updatePlaylistLinks(track.id, cleanTrackLinks(result)),
    ).catch(() => {});
  }

  function moveTrack(id: string, direction: number) {
    setSaved(previous => {
      const index = previous.findIndex(item => item.track.id === id);
      const target = index + direction;
      if (index < 0 || target < 0 || target >= previous.length) return previous;
      const next = [...previous];
      [next[index], next[target]] = [next[target], next[index]];
      return next;
    });
  }

  function listenActions(music: Music) {
    if (music.kind === 'artist') return <Listening key={music.id} music={music}
      chooseTrack={() => openPlaylist({ kind: 'artist', artist: music })} />;
    const isSaved = saved.some(item => item.track.id === music.id);
    return <>
      <button className="playlist-option" onClick={() => openPlaylist({ kind: 'track', track: music })}
        aria-label={'Play ' + music.title}>Play</button>
      <button className="playlist-option" disabled={isSaved || saved.length >= playlistLimit}
        onClick={() => saveTrack(music)} aria-label={(isSaved ? 'Saved ' : 'Save ') + music.title}>
        {isSaved ? 'Saved' : 'Save'}
      </button>
    </>;
  }

  const [trail, setTrail] = useState<Music[]>(() => trailFromHash(window.location.hash));
  const [branch, setBranch] = useState<Branch | null>(null);
  const [showAlternates, setShowAlternates] = useState(false);
  const [branchError, setBranchError] = useState('');
  const [branchRetry, retryBranch] = useState(0);
  const [kind, setKind] = useState<Kind>('artist');
  const [query, setQuery] = useState('');
  const [matches, setMatches] = useState<Music[] | null>(null);
  const [matchIndex, setMatchIndex] = useState(-1);
  const [searchEnabled, setSearchEnabled] = useState(false);
  const [searchNow, setSearchNow] = useState(0);
  const manualSearch = useRef(false);
  const [searchError, setSearchError] = useState('');
  const [randomError, setRandomError] = useState('');
  const [searching, setSearching] = useState(false);
  const [randomizing, setRandomizing] = useState(false);
  const [known, setKnown] = useState<Set<string>>(() => new Set());
  const [lastHidden, setLastHidden] = useState<{ key: string; title: string } | null>(null);
  const [shareStatus, setShareStatus] = useState('');
  const [shareLink, setShareLink] = useState('');
  const [refinements, setRefinements] = useState<Map<string, string[]>>(() => new Map());
  const [refining, setRefining] = useState(false);
  const [refinementMessage, setRefinementMessage] = useState('');
  const refinementRequest = useRef<AbortController | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const resultsHeading = useRef<HTMLHeadingElement>(null);
  const recentSearches = useRef(new Map<string, Music[]>());
  const searchRequest = useRef<AbortController | null>(null);
  const branches = useRef(new Map<string, Branch>());
  const alternateTrails = useRef(new Set<string>());
  const activeTransition = useRef<ViewTransition | null>(null);
  const recentRandom = useRef<string[]>([]);
  const active = trail.at(-1);
  const trailKey = trail.map(item => item.id).join(',');
  const primary = branch?.picks.filter(pick => !known.has(pickArtistKey(pick))) ?? [];
  const replacements = branch?.alternates?.filter(pick => !known.has(pickArtistKey(pick))) ?? [];
  const available = [...primary, ...replacements];
  const refinedIds = refinements.get(trailKey);
  const pageSize = branch?.picks.length ?? 0;
  const firstPicks = orderPicks(primary, available, refinedIds, pageSize);
  const otherPicks = available.filter(pick => !firstPicks.includes(pick))
    .sort((first, second) => {
      if (!refinedIds) return 0;
      const rank = (pick: Pick) => {
        const index = refinedIds.indexOf(pick.id);
        return index < 0 ? Infinity : index;
      };
      return Number(second.deepCut) - Number(first.deepCut) || rank(first) - rank(second);
    }).slice(0, 5);
  const onAlternates = showAlternates && otherPicks.length > 0;
  const shownPicks = onAlternates ? otherPicks : firstPicks;
  const canRefine = branch?.canRefine && available.filter(pick => pick.deepCut).length >= 3;

  useEffect(() => {
    const cached = branches.current.get(trailKey);
    if (!active || cached) return;
    const controller = new AbortController();
    void api<Branch>({
      action: 'branch', kind: active.kind, id: active.id, omit: trail.slice(-13, -1).map(item => item.id).join(','),
    }, controller.signal).then(result => {
      if (controller.signal.aborted) return;
      if (branches.current.size >= 64) {
        const oldest = branches.current.keys().next().value;
        if (oldest) {
          branches.current.delete(oldest);
          alternateTrails.current.delete(oldest);
        }
      }
      branches.current.set(trailKey, result);
      setBranch(result);
    }).catch(error => {
      if (!controller.signal.aborted) setBranchError(error.message);
    });
    return () => controller.abort();
  }, [active, trail, trailKey, branchRetry]);

  function clearSearch() {
    searchRequest.current?.abort();
    setSearchEnabled(false);
    setMatchIndex(-1);
    setMatches(null);
    setSearchError('');
    setRandomError('');
    setSearching(false);
    setRandomizing(false);
  }

  function navigate(next: Music[], event?: { detail: number }) {
    const nextKey = next.map(item => item.id).join(',');
    if (nextKey === trailKey) {
      clearSearch();
      heading.current?.focus({ preventScroll: true });
      return;
    }
    function update() {
      flushSync(() => {
        clearSearch();
        setTrail(next);
        setBranch(branches.current.get(nextKey) ?? null);
        setBranchError('');
        setShareStatus('');
        setShareLink('');
        refinementRequest.current?.abort();
        setRefining(false);
        setRefinementMessage('');
        setShowAlternates(alternateTrails.current.has(nextKey));
      });
      const title = heading.current;
      title?.focus({ preventScroll: true });
      if (title && matchMedia('(max-width: 660px)').matches && title.getBoundingClientRect().bottom < 0) {
        title.closest('.sleeve')?.scrollIntoView({ block: 'start' });
      }
    }
    activeTransition.current?.skipTransition();
    if (event && event.detail > 0 && document.startViewTransition && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
      activeTransition.current = document.startViewTransition(update);
    } else {
      update();
    }
  }

  async function pickRandom(event: MouseEvent<HTMLButtonElement>) {
    if (randomizing) return;
    clearSearch();
    const controller = new AbortController();
    searchRequest.current = controller;
    setRandomizing(true);
    const omit = [...new Set([active?.id, ...recentRandom.current].filter(Boolean))].slice(0, 12);
    try {
      const artist = await api<Music>({ action: 'random', kind: 'artist', omit: omit.join(',') }, controller.signal);
      if (controller.signal.aborted) return;
      recentRandom.current = [artist.id, ...recentRandom.current].slice(0, 11);
      navigate([artist], event);
    } catch (error) {
      if (!controller.signal.aborted) {
        setRandomError((error as Error).message);
        setRandomizing(false);
      }
    }
  }

  useEffect(() => {
    const value = query.trim();
    if (!searchEnabled || value.length < 2) return;
    const controller = new AbortController();
    const immediate = manualSearch.current;
    manualSearch.current = false;
    const key = kind + ':' + value.toLowerCase();
    const cached = recentSearches.current.get(key);
    if (cached) {
      setMatches(cached);
      return;
    }
    let retry: number | undefined;
    function lookup(retried = false) {
      if (controller.signal.aborted) return;
      searchRequest.current = controller;
      setSearching(true);
      void api<Music[]>({ action: 'search', kind, q: value, prefix: '1' }, controller.signal)
        .then(result => {
          if (controller.signal.aborted) return;
          const cache = recentSearches.current;
          const oldest = cache.keys().next().value;
          if (cache.size >= 40 && oldest !== undefined) cache.delete(oldest);
          if (result.length) cache.set(key, result);
          setMatches(result);
          setSearching(false);
        }).catch(error => {
          if (controller.signal.aborted) return;
          if (!retried && (error.status === 503 || error.status === 502)) {
            retry = window.setTimeout(() => lookup(true), 1100);
            return;
          }
          setSearchError(error.message);
          setSearching(false);
        });
    }
    const timer = window.setTimeout(lookup, immediate ? 0 : 300);
    return () => {
      clearTimeout(timer);
      clearTimeout(retry);
      controller.abort();
    };
  }, [query, kind, searchEnabled, searchNow]);

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (matches?.[matchIndex]) {
      navigate([matches[matchIndex]]);
      return;
    }
    clearSearch();
    if (query.trim().length < 2) {
      setSearchError('Enter at least two characters.');
      return;
    }
    manualSearch.current = true;
    setSearchEnabled(true);
    setSearchNow(value => value + 1);
  }

  function hidePick(pick: Pick) {
    const key = pickArtistKey(pick);
    setKnown(previous => new Set([...previous, key]));
    setLastHidden({ key, title: pick.kind === 'recording' ? pick.subtitle ?? pick.title : pick.title });
    resultsHeading.current?.focus({ preventScroll: true });
  }

  async function shareTrail() {
    const link = urlForTrail(window.location.href, trail);
    const shortened = trail.length > shareTrailLimit;
    try {
      await navigator.clipboard.writeText(link);
      setShareStatus(shortened ? 'Copied the last ' + shareTrailLimit + ' stops.' : 'Trail link copied.');
      setShareLink('');
    } catch {
      setShareStatus('Copy the trail link below.');
      setShareLink(link);
    }
  }

  async function refine() {
    if (!active || refining) return;
    if (refinedIds) {
      setRefinements(previous => {
        const next = new Map(previous);
        next.delete(trailKey);
        return next;
      });
      setRefinementMessage('Original order restored.');
      return;
    }
    const controller = new AbortController();
    refinementRequest.current = controller;
    setRefining(true);
    setRefinementMessage('');
    try {
      const result = await api<Refinement>({
        action: 'refine', kind: active.kind, id: active.id, title: active.title,
        artist: active.kind === 'recording' ? active.subtitle ?? '' : '',
        omit: trail.slice(-13, -1).map(item => item.id).join(','),
      }, controller.signal, 'POST');
      if (controller.signal.aborted) return;
      const visibleIds = new Set(available.filter(pick => pick.deepCut).map(pick => pick.id));
      const ids = result.ids.filter(id => visibleIds.has(id));
      if (!ids.length) {
        setRefinementMessage('No stronger order came back. Your original picks are still here.');
        return;
      }
      const updated = orderPicks(primary, available, ids, pageSize);
      const reordered = updated.some((pick, index) => pick.id !== firstPicks[index]?.id);
      setRefinements(previous => {
        const next = new Map(previous);
        const oldest = next.keys().next().value;
        if (next.size >= 64 && oldest) next.delete(oldest);
        next.set(trailKey, ids);
        return next;
      });
      alternateTrails.current.delete(trailKey);
      setShowAlternates(false);
      setRefinementMessage(reordered ? 'Deep cuts reordered with Groq.' : 'Groq ranked the backup deep cuts.');
    } catch (error) {
      if (!controller.signal.aborted) setRefinementMessage((error as Error).message);
    } finally {
      if (!controller.signal.aborted) setRefining(false);
    }
  }

  return <div className="site">
    <header className="masthead">
      <a className="wordmark" href="./"><span className="mark"><Rabbit /></span>Music Rabbit Hole</a>
      <button className="playlist-toggle" ref={playlistTrigger} onClick={() => openPlaylist({ kind: 'playlist' })}>
        My playlist {saved.length > 0 && <span>{saved.length}</span>}
      </button>
    </header>
    <main>
      <span className="search-announcement" role="status">{playlistNotice}</span>
      {!playlistPersistent && <p className="playlist-storage" role="status">Browser storage is unavailable. Your playlist will last for this session.</p>}
      {playlistView && <PlaylistDialog view={playlistView} saved={saved}
        close={() => {
          setPlaylistView(null);
          requestAnimationFrame(() => {
            const opener = playlistOpener.current;
            if (opener?.isConnected && opener.getClientRects().length) opener.focus();
            else playlistTrigger.current?.focus();
          });
        }}
        showPlaylist={() => setPlaylistView({ kind: 'playlist' })}
        loadArtist={loadArtistTracks} loadLinks={getListeningLinks}
        save={saveTrack} updateLinks={updatePlaylistLinks} move={moveTrack}
        remove={id => setSaved(previous => previous.filter(item => item.track.id !== id))} />}
      <div className="search-area">
        <form className="search-form" onSubmit={submit}>
          <fieldset aria-label="Search type">
            <label><input type="radio" name="kind" checked={kind === 'artist'} onChange={() => { setKind('artist'); clearSearch(); setSearchEnabled(true); }} /><span>Artist</span></label>
            <label><input type="radio" name="kind" checked={kind === 'recording'} onChange={() => { setKind('recording'); clearSearch(); setSearchEnabled(true); }} /><span>Song</span></label>
          </fieldset>
          <div className="search-input" aria-busy={searching}>
            <span className="search-indicator" aria-hidden="true">
              <Icon type="search" />
              {searching && <Rabbit hopping />}
            </span>
            <input role="combobox" autoComplete="off" aria-autocomplete="list" aria-expanded={!!matches?.length}
              aria-controls={matches?.length ? 'music-matches' : undefined}
              aria-activedescendant={matches?.[matchIndex] ? 'music-match-' + matchIndex : undefined}
              aria-label={kind === 'artist' ? 'Artist name' : 'Song title'} value={query} maxLength={100}
              placeholder={kind === 'artist' ? 'Start with an artist you love' : 'Song title or title + artist'}
              onChange={event => { setQuery(event.target.value); clearSearch(); setSearchEnabled(true); }}
              onKeyDown={event => {
                if (event.key === 'Escape') clearSearch();
                if (!matches?.length) return;
                if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
                  event.preventDefault();
                  const direction = event.key === 'ArrowDown' ? 1 : -1;
                  setMatchIndex(index => index < 0 && direction < 0 ? matches.length - 1 : (index + direction + matches.length) % matches.length);
                }
              }} />
            <button type="submit">Search <Icon type="arrow" /></button>
          </div>
        </form>
        <span className="search-announcement" role="status">{searching ? 'Finding matches' : ''}</span>
        {searchError && <p className="search-status error" role="alert">{searchError}</p>}
        {matches && <div className="search-results">
          <div className="search-results-head"><strong>{matches.length ? 'Choose a match' : 'No matches found'}</strong><button onClick={clearSearch}>Close</button></div>
          {!!matches.length && <div role="listbox" id="music-matches" aria-label="Music matches">
            {matches.map((music, index) => <button className="match" key={music.id} id={'music-match-' + index}
              role="option" tabIndex={-1} aria-selected={index === matchIndex} onClick={event => navigate([music], event)}>
              <span>{music.title}{music.subtitle && <small>{music.subtitle}</small>}</span><Icon type="arrow" />
            </button>)}
          </div>}
        </div>}
      </div>

      {active ? <div className="workspace">
        <section className="seed" aria-labelledby="current-title">
          <div className="sleeve">
            <div className="sleeve-copy">
              <p>{active.kind === 'artist' ? 'Exploring artist' : 'Exploring song'}</p>
              <h1 ref={heading} id="current-title" tabIndex={-1}>{active.title}</h1>
              {active.subtitle && <p className="seed-subtitle">{active.subtitle}</p>}
              {listenActions(active)}
            </div>
            <RecordGrooves />
          </div>
          {trail.length > 1 && <nav className="trail" aria-label="Discovery trail">
            <ol>{trail.map((music, index) => <li key={index + ':' + music.id}>
              {index > 0 && <Icon type="arrow" />}
              {index === trail.length - 1
                ? <span aria-current="step">{music.title}</span>
                : <button onClick={event => navigate(trail.slice(0, index + 1), event)}>{music.title}</button>}
            </li>)}</ol>
          </nav>}
          <div className="share-controls">
            <button className="trail-share" onClick={() => void shareTrail()}>Share this rabbit hole</button>
            {shareStatus && <p role="status">{shareStatus}</p>}
            {shareLink && <input aria-label="Trail link" value={shareLink} readOnly onFocus={event => event.currentTarget.select()} />}
          </div>
        </section>

        <section className="recommendations" aria-labelledby="next-title" aria-busy={!branch && !branchError}>
          <div className="results-heading">
            <h2 id="next-title" ref={resultsHeading} tabIndex={-1}>{onAlternates ? 'More from this branch' : 'What to listen to next'}</h2>
          </div>
          {branchError && <div className="result-state" role="alert">
            <p>{branchError}</p><button onClick={() => { setBranchError(''); retryBranch(value => value + 1); }}>Try again</button>
          </div>}
          {!branch && !branchError && <div className="result-state" role="status">
            <Rabbit hopping /> Finding related music…
          </div>}
          {branch?.note && <div className="result-state">
            <p>{branch.note}</p>
            {active.artistId && active.subtitle && <button onClick={event => navigate([...trail, {
              id: active.artistId!, title: active.subtitle!.split(' · ')[0], kind: 'artist',
            }], event)}>Explore the artist</button>}
          </div>}
          {lastHidden && <p className="known-feedback" role="status">
            Hid {lastHidden.title} for this session. <button onClick={() => {
              setKnown(previous => {
                const next = new Set(previous);
                next.delete(lastHidden.key);
                return next;
              });
              setLastHidden(null);
            }}>Undo</button>
          </p>}
          {branch && !branch.note && !shownPicks.length && <p className="result-state">You’ve marked every pick in this branch as familiar.</p>}
          {shownPicks.length > 0 && <ul className="picks">
            {shownPicks.map(pick => <li key={pick.id} className="pick">
              <div className="pick-copy">
                <h3>{pick.title}</h3>
                {pick.subtitle && <p className="pick-subtitle">{pick.subtitle}</p>}
                <p className="pick-reason">{pick.deepCut && <span className="deep-label" title="Artist has fewer than 3,000 listeners in the data we use">Deep cut</span>}{pick.reason}</p>
                <button className="known-button" aria-label={'Already know ' + (pick.kind === 'recording' ? pick.subtitle ?? pick.title : pick.title)}
                  onClick={() => hidePick(pick)}>Already know this</button>
              </div>
              <div className="pick-actions">
                {listenActions(pick)}
                <button className="deeper" aria-label={'Go deeper from ' + pick.title}
                  onClick={event => navigate([...trail, pick], event)}>Go deeper <Icon type="arrow" /></button>
              </div>
            </li>)}
          </ul>}
          <div className="result-actions">
          {!!otherPicks.length && <button className="more-picks" onClick={() => {
            if (showAlternates) alternateTrails.current.delete(trailKey);
            else alternateTrails.current.add(trailKey);
            setShowAlternates(!showAlternates);
            resultsHeading.current?.focus();
          }}>{onAlternates ? 'Back to first picks' : 'More picks'} <Icon type="arrow" /></button>}
          {(canRefine || refinedIds) && <button className="more-picks refine-picks" disabled={refining} onClick={() => void refine()}>
            {refining ? 'Refining deep cuts…' : refinedIds ? 'Use original order' : 'Refine deep cuts'}
          </button>}
          </div>
          {refinementMessage && <p className="known-feedback" role="status">{refinementMessage}</p>}
        </section>
      </div> : <section className="sleeve welcome" aria-labelledby="welcome-title">
        <div className="sleeve-copy">
          <h1 id="welcome-title">Start with something you love.</h1>
          <p>Pick an artist or song. Follow whatever sounds worth hearing next.</p>
          <button className="random-button" onClick={pickRandom} disabled={randomizing}>
            <Icon type="shuffle" /> {randomizing ? 'Picking an artist…' : 'Random artist'}
          </button>
          {randomError && <p role="alert">{randomError}</p>}
        </div>
        <RecordGrooves />
      </section>}

      <footer className="footer">
        {active && <div className="starters">
          <button onClick={pickRandom} disabled={randomizing}><Icon type="shuffle" /> {randomizing ? 'Picking an artist…' : 'Random artist'}</button>
          {randomError && <p role="alert">{randomError}</p>}
        </div>}
        <div className="credits">Music catalog data from <a href="https://musicbrainz.org/">MusicBrainz</a></div>
      </footer>
    </main>
  </div>;
}

createRoot(document.getElementById('root')!).render(<App />);
