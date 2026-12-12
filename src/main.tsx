import { discoveryId, saveArtistMatch } from './artistCache';
import { Analytics, type BeforeSendEvent } from '@vercel/analytics/react';
import { sharedPlaylistFromHash } from './playlistShare';
import { useCallback, useEffect, useRef, useState, type FormEvent, type MouseEvent } from 'react';
import { createRoot } from 'react-dom/client';
import { flushSync } from 'react-dom';
import '@fontsource/barlow-condensed/latin-700.css';
import '@fontsource/barlow-condensed/latin-800.css';
import '@fontsource/instrument-sans/latin-400.css';
import '@fontsource/instrument-sans/latin-600.css';
import './style.css';
import { Icon } from './icon';
import { TrailMap } from './trailMap';
import { Rabbit } from './rabbit';
import { cleanTrackLinks } from './trackLinks';
import { PlaylistDialog, SaveTrackButton, playlistLimit, readPlaylist, storePlaylist, type PlaylistView, type SavedTrack } from './playlist';
import { addTrail, mapFromHash, urlForMap, type ArtistArtwork, shareTrailLimit, trailFromHash, urlForTrail, type Branch, type Kind, type Links, type Music, type Pick, type Refinement } from './music';

async function api<T>(params: Record<string, string>, signal?: AbortSignal, method = 'GET'): Promise<T> {
  const response = await fetch('/api/music?' + new URLSearchParams(params), { signal, method });
  if (!response.ok) {
    const data = await response.json().catch(() => null);
    throw Object.assign(new Error(data?.error || 'The music service is temporarily unavailable.'), { status: response.status });
  }
  return await response.json() as T;
}

async function loadMusic<T>(params: Record<string, string>, signal?: AbortSignal, delays = [1100]): Promise<T> {
  for (const delay of delays) {
    try {
      return await api<T>(params, signal);
    } catch (error) {
      const status = (error as { status?: number }).status;
      if (signal?.aborted || (![408, 429, 500, 502, 503, 504].includes(status ?? 0)
        && !(error instanceof TypeError))) throw error;
      await new Promise<void>(resolve => window.setTimeout(resolve, delay));
      signal?.throwIfAborted();
    }
  }
  return api<T>(params, signal);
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
  const request = loadMusic<Links>(params, undefined, [600, 1250]).then(result => {
    if (!Object.keys(result).length && listeningLinks.get(key) === request) listeningLinks.delete(key);
    return result;
  }).catch(error => {
    if (listeningLinks.get(key) === request) listeningLinks.delete(key);
    throw error;
  });
  listeningLinks.set(key, request);
  return request;
}

function loadArtistTracks(artist: Music, signal: AbortSignal) {
  return loadMusic<Music[]>({ action: 'tracks', kind: 'artist', id: artist.id }, signal, [600, 1250]);
}

function RecordGrooves() {
  return <div className="record" aria-hidden="true">
    <i /><i /><i /><i /><i /><i />
    <div className="record-label">
      <div className="vinyl-runners">{Array.from({ length: 6 }, (_, index) =>
        <span key={index} className="vinyl-runner" style={{ rotate: index * 60 + 'deg', animationDelay: index * -40 + 'ms' }}>
          <Rabbit hopping />
        </span>,
      )}</div>
    </div>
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

const resumeKey = 'rabbit-hole-last-route-v1';

function readResume() {
  try {
    const hash = localStorage.getItem(resumeKey) ?? '';
    const path = trailFromHash(hash);
    return path.length ? { path, nodes: mapFromHash(hash) } : null;
  } catch {
    return null;
  }
}

function featuredFromHash(hash: string) {
  const value = new URLSearchParams(hash.slice(1)).get('featured');
  return value ? trailFromHash('#' + new URLSearchParams({ trail: value }))[0] : undefined;
}

function App() {
  const [rabbitHop, setRabbitHop] = useState(0);
  const [saved, setSaved] = useState<SavedTrack[]>(readPlaylist);
  const [playlistOpenRequest, setPlaylistOpenRequest] = useState(0);
  const [playlistView, setPlaylistView] = useState<PlaylistView | null>(() => sharedPlaylistFromHash(window.location.hash));
  const [playlistPersistent, setPlaylistPersistent] = useState(true);
  const [playlistNotice, setPlaylistNotice] = useState('');
  const playlistTrigger = useRef<HTMLButtonElement>(null);
  const playlistOpener = useRef<HTMLElement | null>(null);
  const discoveryScroll = useRef(0);

  function leaveSharedLink() {
    if (window.location.hash.startsWith('#playlist=')) {
      const url = new URL(window.location.href);
      url.hash = '';
      window.history.replaceState(window.history.state, '', url);
    }
  }

  function saveSharedCopy(tracks: SavedTrack[]) {
    const existing = new Set(saved.map(item => item.track.id.toLowerCase()));
    const missing = tracks.filter(item => !existing.has(item.track.id));
    const additions = missing.slice(0, Math.max(0, playlistLimit - saved.length));
    if (!missing.length) return 'These tracks are already in My playlist.';
    if (!additions.length) return 'My playlist is full.';
    const next = [...saved, ...additions];
    const persisted = storePlaylist(next);
    setSaved(next);
    const count = additions.length;
    const message = 'Added ' + count + (count === 1 ? ' track' : ' tracks') + ' to My playlist.';
    if (!persisted) return message + ' Saved for this session only.';
    return count < missing.length ? message + ' My playlist is now full.' : message;
  }

  function restoreDiscovery() {
    leaveSharedLink();
    requestAnimationFrame(() => {
      window.scrollTo({ top: discoveryScroll.current, behavior: 'instant' });
      const opener = playlistOpener.current;
      if (opener?.isConnected && opener.getClientRects().length) opener.focus({ preventScroll: true });
      else playlistTrigger.current?.focus({ preventScroll: true });
    });
  }
  const updatePlaylistLinks = useCallback((id: string, links: Links) => {
    setSaved(previous => {
      const existing = previous.find(item => item.track.id === id);
      if (!existing) return previous;
      const merged = { ...existing.links, ...links };
      if (JSON.stringify(existing.links) === JSON.stringify(merged)) return previous;
      return previous.map(item => item.track.id === id ? { ...item, links: merged } : item);
    });
  }, []);

  useEffect(() => {
    setPlaylistPersistent(storePlaylist(saved));
  }, [saved]);

  function openPlaylist(next: PlaylistView) {
    if (next.kind !== 'shared') leaveSharedLink();
    if (!playlistView || document.querySelector('.queue-mini')) {
      playlistOpener.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    }
    if (next.kind === 'playlist' && !document.querySelector('.queue-page')) discoveryScroll.current = window.scrollY;
    setPlaylistView(next);
    setPlaylistOpenRequest(value => value + 1);
  }

  function saveTrack(track: Music, links?: Links) {
    if (saved.some(item => item.track.id === track.id) || saved.length >= playlistLimit) return;
    setSaved(previous => previous.some(item => item.track.id === track.id) || previous.length >= playlistLimit
      ? previous : [...previous, { track, links }]);
    setPlaylistNotice('Saved ' + track.title + ' to your playlist.');
    if ('deepCut' in track && track.deepCut === true && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
      setRabbitHop(value => value + 1);
    }
    if (!links?.['Apple Music'] || !links.Spotify) void getListeningLinks(track).then(result =>
      updatePlaylistLinks(track.id, cleanTrackLinks(result)),
    ).catch(() => {});
  }

  function moveTrack(id: string, targetId: string) {
    setSaved(previous => {
      const index = previous.findIndex(item => item.track.id === id);
      const target = previous.findIndex(item => item.track.id === targetId);
      if (index < 0 || target < 0 || index === target) return previous;
      const next = [...previous];
      const [item] = next.splice(index, 1);
      next.splice(target, 0, item);
      return next;
    });
  }

  function restoreTrack(item: SavedTrack, index: number) {
    if (saved.length >= playlistLimit || saved.some(entry => entry.track.id === item.track.id)) return false;
    setSaved(previous => [...previous.slice(0, index), item, ...previous.slice(index)]);
    return true;
  }

  function listenActions(music: Music) {
    const isSaved = saved.some(item => item.track.id === music.id);
    return <div className="listen-actions">
      <button className="listen-button" aria-haspopup="dialog" aria-label={'Listen to ' + music.title}
        onClick={() => openPlaylist(music.kind === 'artist'
          ? { kind: 'artist', artist: music } : { kind: 'track', track: music })}>
        <Icon type="headphones" /> Listen
      </button>
      {music.kind === 'recording' && <SaveTrackButton track={music} saved={isSaved}
        full={saved.length >= playlistLimit} save={() => saveTrack(music, music.links)} />}
    </div>;
  }

  const [quietVinyl, setQuietVinyl] = useState(false);
  const [drawTrail, setDrawTrail] = useState(false);
  const [trail, setTrail] = useState<Music[]>(() => trailFromHash(window.location.hash));
  const [map, setMap] = useState(() => addTrail(mapFromHash(window.location.hash), trail));
  const [mapOpen, setMapOpen] = useState(false);
  const [resume] = useState(readResume);
  const [shareOpen, setShareOpen] = useState(false);
  const [featured, setFeatured] = useState(() => featuredFromHash(window.location.hash));
  const [artwork, setArtwork] = useState<{ id: string; image: ArtistArtwork }>();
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
  const searchOptions = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (matchIndex < 0) return;
    const list = searchOptions.current;
    const option = list?.children[matchIndex] as HTMLElement | undefined;
    if (!list || !option) return;
    const bounds = list.getBoundingClientRect();
    const focus = option.getBoundingClientRect();
    if (focus.bottom > bounds.bottom) list.scrollTop += focus.bottom - bounds.bottom;
    if (focus.top < bounds.top) list.scrollTop -= bounds.top - focus.top;
  }, [matchIndex, matches]);
  useEffect(() => {
    const list = searchOptions.current;
    if (!list || !matches?.length) return;
    function sizeList() {
      const viewport = window.visualViewport;
      const bottom = viewport ? viewport.offsetTop + viewport.height : window.innerHeight;
      list?.style.setProperty('--search-height', Math.max(96, bottom - list.getBoundingClientRect().top - 18) + 'px');
    }
    sizeList();
    window.addEventListener('resize', sizeList);
    window.visualViewport?.addEventListener('resize', sizeList);
    window.visualViewport?.addEventListener('scroll', sizeList);
    return () => {
      window.removeEventListener('resize', sizeList);
      window.visualViewport?.removeEventListener('resize', sizeList);
      window.visualViewport?.removeEventListener('scroll', sizeList);
    };
  }, [matches]);
  const active = trail.at(-1);
  const trailKey = trail.map(item => item.id).join(',');
  const priorArtistNames = trail.slice(-13, -1).filter(item => item.kind === 'artist')
    .map(item => item.title.slice(0, 200)).join('\n');
  const artworkId = active?.kind === 'artist' ? active.id : active?.artistId;
  const cover = artwork?.id === artworkId ? artwork?.image : undefined;
  const root = map.findIndex(node => node.parent === -1 && node.music.id === trail[0]?.id && node.music.kind === trail[0]?.kind);
  const currentMap = map.flatMap((node, index) => {
    let ancestor = index;
    while (map[ancestor].parent >= 0) ancestor = map[ancestor].parent;
    return ancestor === root ? [{ ...node, index }] : [];
  });
  const mapPositions = new Map(currentMap.map((node, index) => [node.index, index]));
  const visibleMap = currentMap.map(({ music, parent }) => ({ music, parent: mapPositions.get(parent) ?? -1 }));
  const hasBranches = visibleMap.length > trail.length;
  const mapLink = hasBranches ? urlForMap(window.location.href, trail, visibleMap) : undefined;
  useEffect(() => {
    if (!active) return;
    try {
      const link = urlForMap(window.location.href, trail, visibleMap) ?? urlForTrail(window.location.href, trail);
      localStorage.setItem(resumeKey, new URL(link).hash);
    } catch {
      // Browsing and sharing still work without browser storage.
    }
  }, [trail, map]);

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
  const firstReason = shownPicks[0]?.reason;
  const appleCaption = 'Similar on Apple Music';
  let sharedReason: string | undefined;
  if (shownPicks.length > 1 && firstReason) {
    if (shownPicks.every(pick => pick.reason === firstReason)) sharedReason = firstReason;
    else if (shownPicks.every(pick => pick.reason.startsWith(appleCaption + ' · '))) sharedReason = appleCaption;
  }
  const canRefine = branch?.canRefine && available.filter(pick => pick.deepCut).length >= 3;

  useEffect(() => {
    const cached = branches.current.get(trailKey);
    if (!active || cached) return;
    const controller = new AbortController();
    let retry: number | undefined;
    const request = (id: string) => loadMusic<Branch>({
      action: 'branch', kind: active.kind, id, omit: [...new Set(trail.slice(-13, -1).map(item => item.id))].sort().join(','),
      title: active.title, artist: active.kind === 'recording' ? active.subtitle ?? '' : '',
      omitArtists: priorArtistNames,
    }, controller.signal).then(result => ({ ...result, requestId: id }));
    const show = (result: Branch) => {
      if (controller.signal.aborted) return;
      saveArtistMatch(active, result.resolvedArtistId);
      if (branches.current.size >= 64) {
        const oldest = branches.current.keys().next().value;
        if (oldest) {
          branches.current.delete(oldest);
          alternateTrails.current.delete(oldest);
        }
      }
      if (result.picks.some(pick => pick.deepCut)) branches.current.set(trailKey, result);
      setBranch(result);
    };
    const id = discoveryId(active);
    void request(id).catch(error => {
      if (controller.signal.aborted || id === active.id) throw error;
      return request(active.id);
    }).then(result => {
      show(result);
      if (controller.signal.aborted || active.kind !== 'artist' || result.picks.some(pick => pick.deepCut)) return;
      // Wait out the server's ten-second empty-result cache. Keep the first page on failure.
      retry = window.setTimeout(() => {
        void request(discoveryId(active)).then(next => {
          if (next.picks.some(pick => pick.deepCut)) show(next);
        }).catch(() => {});
      }, 12000);
    }).catch(error => {
      if (!controller.signal.aborted) setBranchError(error.message);
    });
    return () => {
      controller.abort();
      window.clearTimeout(retry);
    };
  }, [active, trail, trailKey, branchRetry, priorArtistNames]);

  useEffect(() => {
    if (!artworkId) return;
    const controller = new AbortController();
    const id = artworkId;
    let retry: number | undefined;
    async function loadArtwork(allowRetry: boolean) {
      try {
        const image = await api<ArtistArtwork | null>(
          { action: 'artwork', kind: 'artist', id }, controller.signal,
        );
        if (image && !controller.signal.aborted) setArtwork({ id, image });
      } catch (error) {
        const status = (error as { status?: number }).status;
        if (allowRetry && !controller.signal.aborted && (status === 503 || status === 502)) {
          retry = window.setTimeout(() => void loadArtwork(false), 1400);
        }
      }
    }
    void loadArtwork(true);
    return () => {
      controller.abort();
      window.clearTimeout(retry);
    };
  }, [artworkId]);

  function clearSearch(keepMatches = false) {
    searchRequest.current?.abort();
    setSearchEnabled(false);
    setMatchIndex(-1);
    if (!keepMatches) setMatches(null);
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
    let branchFlight: 'forward' | 'back' | undefined;
    let oldTitle: HTMLElement | null = null;
    let newTitle: HTMLElement | null = null;
    function pickTitle(id?: string) {
      return id ? document.getElementById('pick-title-' + id) : null;
    }
    function update() {
      oldTitle?.removeAttribute('data-flight-title');
      flushSync(() => {
        clearSearch();
        setQuietVinyl(Boolean(branchFlight));
        setDrawTrail(Boolean(event?.detail && !branchFlight && next.length === trail.length + 1 && next.at(-2)?.id === active?.id));
        if (matchMedia('(max-width: 660px)').matches) setMapOpen(false);
        setTrail(next);
        setMap(previous => addTrail(previous, next));
        setBranch(branches.current.get(nextKey) ?? null);
        setBranchError('');
        setShareStatus('');
        setShareOpen(false);
        setFeatured(undefined);
        setShareLink('');
        refinementRequest.current?.abort();
        setRefining(false);
        setRefinementMessage('');
        setShowAlternates(alternateTrails.current.has(nextKey));
      });
      const title = heading.current;
      newTitle = branchFlight === 'forward' ? title
        : branchFlight === 'back' ? pickTitle(active?.id) : null;
      newTitle?.setAttribute('data-flight-title', '');
      title?.focus({ preventScroll: true });
      if (title && matchMedia('(max-width: 660px)').matches && title.getBoundingClientRect().bottom < 0) {
        title.closest('.sleeve')?.scrollIntoView({ block: 'start' });
      }
    }
    activeTransition.current?.skipTransition();
    const enteringDiscovery = !active && next.length > 0;
    if ((enteringDiscovery || (event?.detail ?? 0) > 0) && document.startViewTransition
      && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
      const page = document.documentElement;
      const style = page.style;
      page.removeAttribute('data-branch-flight');
      document.querySelectorAll('[data-flight-title]').forEach(title => title.removeAttribute('data-flight-title'));
      page.toggleAttribute('data-entering-discovery', enteringDiscovery);
      const backwards = next.length < trail.length
        && next.every((item, index) => item.id === trail[index].id && item.kind === trail[index].kind);
      if (next.length === trail.length + 1 && next.at(-2)?.id === active?.id) {
        oldTitle = pickTitle(next.at(-1)?.id);
        if (oldTitle) branchFlight = 'forward';
      } else if (backwards && next.length === trail.length - 1 && active) {
        const previous = branches.current.get(nextKey);
        const candidates = alternateTrails.current.has(nextKey) ? previous?.alternates : previous?.picks;
        if (candidates?.some(pick => pick.id === active.id) && !known.has(pickArtistKey(active))) {
          oldTitle = heading.current;
          if (oldTitle) branchFlight = 'back';
        }
      }
      if (branchFlight) {
        page.setAttribute('data-branch-flight', branchFlight);
        oldTitle?.setAttribute('data-flight-title', '');
      }
      style.setProperty('--sleeve-direction', backwards ? '-1' : '1');
      const transition = document.startViewTransition(update);
      activeTransition.current = transition;
      void transition.finished.catch(() => {}).then(() => {
        if (activeTransition.current === transition) {
          style.removeProperty('--sleeve-direction');
          page.removeAttribute('data-entering-discovery');
          page.removeAttribute('data-branch-flight');
          oldTitle?.removeAttribute('data-flight-title');
          newTitle?.removeAttribute('data-flight-title');
        }
      });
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
      const artist = await loadMusic<Music>({ action: 'random', kind: 'artist', omit: omit.join(',') }, controller.signal);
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
    const cached = immediate ? undefined : recentSearches.current.get(key);
    if (cached) {
      setMatches(cached);
      return;
    }
    let retry: number | undefined;
    function lookup(retried = false) {
      if (controller.signal.aborted) return;
      searchRequest.current = controller;
      setSearching(true);
      const params: Record<string, string> = { action: 'search', kind, q: value };
      if (!immediate) params.prefix = '1';
      if (retried) params.fallback = '1';
      void api<Music[]>(params, controller.signal)
        .then(result => {
          if (controller.signal.aborted) return;
          if (!immediate && result.length) {
            const cache = recentSearches.current;
            const oldest = cache.keys().next().value;
            if (cache.size >= 40 && oldest !== undefined) cache.delete(oldest);
            cache.set(key, result);
          }
          setMatches(result);
          setMatchIndex(-1);
          setSearching(false);
        }).catch(error => {
          if (controller.signal.aborted) return;
          if (immediate && !retried && (error.status === 503 || error.status === 502)) {
            retry = window.setTimeout(() => lookup(true), 1100);
            return;
          }
          if (immediate) setSearchError(error.message);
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
    clearSearch(query.trim().length >= 2);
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

  async function shareTrail(includeMap = false) {
    const url = new URL((includeMap ? mapLink : undefined) ?? urlForTrail(window.location.href, trail));
    if (featured) {
      const params = new URLSearchParams(url.hash.slice(1));
      const featuredUrl = new URL(urlForTrail(url.href, [featured]));
      const featuredTrail = new URLSearchParams(featuredUrl.hash.slice(1)).get('trail');
      if (featuredTrail) params.set('featured', featuredTrail);
      url.hash = params.toString();
    }
    const link = url.href;
    const shortened = trail.length > shareTrailLimit;
    try {
      await navigator.clipboard.writeText(link);
      setShareStatus(shortened ? 'Copied the last ' + shareTrailLimit + ' stops.' : includeMap ? 'Rabbit hole map copied.' : 'Trail link copied.');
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
        action: 'refine', kind: active.kind, id: branch?.requestId ?? active.id, title: active.title,
        artist: active.kind === 'recording' ? active.subtitle ?? '' : '',
        omitArtists: priorArtistNames,
        omit: [...new Set(trail.slice(-13, -1).map(item => item.id))].sort().join(','),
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
        {rabbitHop
          ? <span key={rabbitHop} className="playlist-rabbit" onAnimationEnd={() => setRabbitHop(0)}><Rabbit /></span>
          : <Icon type="playlist" />} My playlist
      </button>
    </header>
    <main>
      <span className="search-announcement" role="status">{playlistNotice}</span>
      {!playlistPersistent && <p className="playlist-storage" role="status">Browser storage is unavailable. Your playlist will last for this session.</p>}
      {playlistView && <PlaylistDialog key={playlistView.kind === 'shared' ? 'shared' : 'local'}
        view={playlistView} saved={saved} saveCopy={saveSharedCopy} openRequest={playlistOpenRequest}
        close={() => {
          setPlaylistView(null);
          if (playlistView.kind === 'playlist' || playlistView.kind === 'shared') restoreDiscovery();
          else requestAnimationFrame(() => (playlistOpener.current ?? playlistTrigger.current)?.focus({ preventScroll: true }));
        }}
        rememberDiscovery={() => { discoveryScroll.current = window.scrollY; }}
        restoreDiscovery={restoreDiscovery}
        discover={track => {
          leaveSharedLink();
          setPlaylistView(null);
          const alreadyActive = active?.kind === 'recording' && active.id === track.id;
          navigate(alreadyActive ? trail : [...trail, track], { detail: 1 });
        }}
        showPlaylist={() => openPlaylist({ kind: 'playlist' })}
        loadArtist={loadArtistTracks} loadLinks={getListeningLinks}
        save={saveTrack} updateLinks={updatePlaylistLinks} move={moveTrack} restoreTrack={restoreTrack}
        clearPlaylist={() => setSaved([])}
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
              placeholder={kind === 'artist' ? 'Search artists' : 'Song title or title + artist'}
              onChange={event => {
                const value = event.target.value;
                setQuery(value);
                clearSearch(value.trim().length >= 2 && Boolean(matches?.length));
                setSearchEnabled(true);
              }}
              onKeyDown={event => {
                if (event.key === 'Escape') clearSearch();
                if (!matches?.length) return;
                if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
                  event.preventDefault();
                  const direction = event.key === 'ArrowDown' ? 1 : -1;
                  setMatchIndex(index => index < 0 && direction < 0 ? matches.length - 1 : (index + direction + matches.length) % matches.length);
                }
              }} />
            <button type="submit" aria-label="Search"><Icon type="arrow" /></button>
          </div>
        </form>
        <span className="search-announcement" role="status">{searching ? 'Finding matches' : ''}</span>
        {searchError && <p className="search-status error" role="alert">{searchError}</p>}
        {matches && <div className="search-results">
          {!matches.length && <p role="status">No matches found.</p>}
          {!!matches.length && <div ref={searchOptions} role="listbox" id="music-matches" aria-label="Music matches">
            {matches.map((music, index) => <button className="match" key={music.id} id={'music-match-' + index}
              role="option" tabIndex={-1} aria-selected={index === matchIndex} onClick={event => navigate([music], event)}>
              <span>{music.title}{music.subtitle && <small>{music.subtitle}</small>}</span><Icon type="arrow" />
            </button>)}
          </div>}
        </div>}
      </div>

      {active ? <div className="workspace">
        <section className="seed" aria-labelledby="current-title">
          <div className={'sleeve' + (cover ? ' sleeve-art' : '') + (quietVinyl ? ' sleeve-quiet' : '')}>
            {cover && <img className="sleeve-photo" src={cover.url} alt="" onError={() => setArtwork(undefined)} />}
            <div className="sleeve-copy">
              <h1 ref={heading} id="current-title" tabIndex={-1}>{active.title}</h1>
              {active.subtitle && <p className="seed-subtitle">{active.subtitle}</p>}
              {listenActions(active)}
            </div>
            {!cover && <RecordGrooves key={trailKey} />}
          </div>
          {cover && <a className="sleeve-credit" href={cover.source} target="_blank" rel="noopener noreferrer">
            Photo by {cover.credit} · {cover.license}
          </a>}
          {trail.length > 1 && <nav className="trail" aria-label="Discovery trail">
            <ol>{trail.map((music, index) => <li key={index + ':' + music.id}
              className={index > 0 && index < trail.length - 2 ? 'trail-middle' : undefined}>
              {index > 0 && <span aria-hidden="true"
                className={drawTrail && index === trail.length - 1 ? 'trail-link trail-link-new' : 'trail-link'} />}
              {index === trail.length - 1
                ? <span aria-current="step">{music.title}</span>
                : <button onClick={event => navigate(trail.slice(0, index + 1), event)}>{music.title}</button>}
            </li>)}</ol>
          </nav>}
          <div className="share-controls">
            {visibleMap.length > 1 && <>
              <button className="trail-share desktop-trail-toggle" aria-expanded={mapOpen} aria-controls="discovery-map"
                onClick={() => setMapOpen(value => !value)}>{mapOpen ? 'Hide map' : 'View map'}</button>
              <button className="mobile-trail-toggle" type="button" aria-expanded={mapOpen} aria-controls="discovery-map"
                onClick={() => setMapOpen(value => !value)}>
                <span>Trail · <strong>{active.title}</strong></span><Icon type="chevron" />
              </button>
            </>}
            <button className="trail-share" aria-expanded={shareOpen} aria-controls="trail-share-preview"
              onClick={() => setShareOpen(value => !value)}>{shareOpen ? 'Hide share preview' : 'Share this trail'}</button>
          </div>
          {featured && !shareOpen && <button className="trail-share" onClick={event => navigate([...trail, featured], event)}>
            Explore featured find · {featured.title}
          </button>}
          <div id="trail-share-preview" hidden={!shareOpen}>
            <div className="share-preview">
              <div className="share-preview-route">
                <span>{trail[0].title}</span>
                {trail.length > 1 && <><Icon type="arrow" /><strong>{active.title}</strong></>}
              </div>
              {featured && <p>Featured find · <strong>{featured.title}</strong></p>}
              {(branch?.picks.length ?? 0) > 0 && <details className="share-find">
                <summary>Choose a featured find</summary>
                <div>{branch?.picks.map(pick => <button type="button" className="playlist-quiet" key={pick.id}
                  aria-pressed={featured?.id === pick.id} onClick={() => setFeatured(current => current?.id === pick.id ? undefined : pick)}>
                  {pick.title}
                </button>)}</div>
              </details>}
              <div className="share-preview-actions">
                <button className="deeper" type="button" onClick={() => void shareTrail()}>Copy trail link</button>
                {mapLink && <button className="playlist-quiet" type="button" onClick={() => void shareTrail(true)}>Copy full map</button>}
              </div>
              {shareStatus && <p role="status">{shareStatus}</p>}
              {shareLink && <input aria-label="Trail link" value={shareLink} readOnly onFocus={event => event.currentTarget.select()} />}
            </div>
          </div>
          <div id="discovery-map" hidden={!mapOpen}>
            {mapOpen && <TrailMap nodes={visibleMap} current={trail} visit={navigate} />}
          </div>
        </section>

        <section className="recommendations" aria-labelledby="next-title" aria-busy={!branch && !branchError}>
          <div className="results-heading">
            <h2 id="next-title" ref={resultsHeading} tabIndex={-1}>{onAlternates ? 'More from this branch' : 'Listen next'}</h2>
            {sharedReason && <p className="pick-reason" id="shared-pick-reason">{sharedReason}</p>}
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
          {branch && !branch.note && !shownPicks.length && <p className="result-state">
            {pageSize ? 'You’ve marked every pick in this branch as familiar.' : 'No related tracks found for this stop.'}
          </p>}
          {shownPicks.length > 0 && <ul className={drawTrail ? "picks picks-arriving" : "picks"} key={trailKey}
            aria-describedby={sharedReason ? 'shared-pick-reason' : undefined}>
            {shownPicks.map((pick, index) => {
              const reason = sharedReason === pick.reason ? ''
                : sharedReason === appleCaption ? pick.reason.slice(appleCaption.length + ' · '.length) : pick.reason;
              return <li key={pick.id} className="pick" style={{ animationDelay: index * 37 + 'ms' }}>
                <div className="pick-copy">
                  <h3 id={'pick-title-' + pick.id}>{pick.title}</h3>
                  {pick.kind === 'recording' && pick.subtitle && <p className="pick-subtitle">{pick.subtitle}</p>}
                  {(pick.deepCut || reason) && <p className="pick-reason">{pick.deepCut && <span className="deep-label" title="Artist has fewer than 3,000 listeners in the data we use">Deep cut</span>}{reason}</p>}

                </div>
                <div className="pick-actions">
                  {listenActions(pick)}
                  <button className="deeper" aria-label={'Go deeper from ' + pick.title}
                    onClick={event => navigate([...trail, pick], event)}>{pick.kind === 'recording' ? 'More like this track' : 'Go deeper'} <Icon type="arrow" /></button>
                  <details className="pick-menu">
                    <summary aria-label={'More actions for ' + pick.title}><Icon type="more" /></summary>
                    <button className="known-button" type="button" onClick={() => hidePick(pick)}>Already know</button>
                  </details>
                </div>
              </li>;
            })}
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
          <h1 id="welcome-title" aria-label="Start with something you love.">
            <span className="poster-line" aria-hidden="true">Start with</span>{' '}
            <span className="poster-line" aria-hidden="true">something</span>{' '}
            <span className="poster-line" aria-hidden="true">you love.</span>
          </h1>
          <p>Pick an artist or song. Follow whatever sounds worth hearing next.</p>
          <button className="random-button" onClick={pickRandom} disabled={randomizing}>
            <Icon type="shuffle" /> {randomizing ? 'Picking an artist…' : 'Random artist'}
          </button>
          {resume && <button type="button" className="resume-trail" onClick={event => {
            setMap(previous => resume.nodes.length && !previous.length ? resume.nodes : previous);
            navigate(resume.path, event);
          }}>Resume · {resume.path.at(-1)?.title} <Icon type="arrow" /></button>}
          {randomError && <p role="alert">{randomError}</p>}
        </div>
        <RecordGrooves />
      </section>}

      <footer className="footer">
        {active && <div className="starters">
          <button onClick={pickRandom} disabled={randomizing}><Icon type="shuffle" /> {randomizing ? 'Picking an artist…' : 'Random artist'}</button>
          {randomError && <p role="alert">{randomError}</p>}
        </div>}
        <details className="credits">
          <summary>Credits</summary>
          <p>Music catalog data from <a href="https://musicbrainz.org/">MusicBrainz</a>. Artist IDs from <a href="https://www.wikidata.org/">Wikidata</a>.
            Supplementary data is licensed under <a href="https://creativecommons.org/licenses/by-nc-sa/3.0/">CC BY-NC-SA 3.0</a>.</p>
        </details>
      </footer>
    </main>
  </div>;
}

function sanitizeAnalyticsUrl(event: BeforeSendEvent): BeforeSendEvent {
  const url = new URL(event.url, window.location.origin);
  url.search = '';
  url.hash = '';
  return { ...event, url: url.href };
}

createRoot(document.getElementById('root')!).render(<>
  <App />
  {import.meta.env.PROD && <Analytics beforeSend={sanitizeAnalyticsUrl} />}
</>);
