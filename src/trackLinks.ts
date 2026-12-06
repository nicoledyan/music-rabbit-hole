import type { Links, Service } from './music';

export const services: Service[] = ['Spotify', 'Apple Music', 'SoundCloud', 'YouTube'];

const videoId = /^[\w-]{11}$/;

function youtubeId(url: URL) {
  if (url.hostname === 'youtu.be') return url.pathname.slice(1);
  if (!['www.youtube.com', 'youtube.com', 'music.youtube.com'].includes(url.hostname)) return '';
  return url.pathname === '/watch' ? url.searchParams.get('v') ?? '' : url.pathname.match(/^\/(?:shorts|embed)\/([\w-]+)\/?$/)?.[1] ?? '';
}

export function trackLink(service: Service, value: unknown): URL | undefined {
  if (typeof value !== 'string') return;
  try {
    const url = new URL(value);
    if (url.protocol !== 'https:' || url.username || url.password || url.port) return;
    switch (service) {
      case 'Spotify':
        return url.hostname === 'open.spotify.com' && /^\/(?:intl-[a-z-]+\/)?track\/[a-z0-9]+\/?$/i.test(url.pathname) ? url : undefined;
      case 'Apple Music':
        return url.hostname === 'music.apple.com' &&
          (/^\/[a-z]{2}\/song\/(?:[^/]+\/)?\d+\/?$/i.test(url.pathname)
            || (/^\/[a-z]{2}\/album\//i.test(url.pathname) && /^\d+$/.test(url.searchParams.get('i') ?? ''))) ? url : undefined;
      case 'YouTube':
        return videoId.test(youtubeId(url)) ? url : undefined;
      case 'SoundCloud':
        return ['soundcloud.com', 'www.soundcloud.com'].includes(url.hostname)
          && /^\/[\w-]+\/[\w-]+\/?$/.test(url.pathname)
          && !/^\/(?:discover|search|you|stream)\/|\/(?:tracks|albums|sets|likes|reposts|followers|following|popular-tracks)\/?$/i.test(url.pathname) ? url : undefined;
    }
  } catch {
    return;
  }
}

export function cleanTrackLinks(input: unknown): Links {
  if (typeof input !== 'object' || !input) return {};
  const source = input as Links;
  return Object.fromEntries(services.flatMap(service => {
    const url = trackLink(service, source[service]);
    return url ? [[service, url.href]] : [];
  }));
}

export function embedFor(service: Service, direct: string): string | undefined {
  const url = trackLink(service, direct);
  if (!url) return;
  switch (service) {
    case 'Spotify':
      return 'https://open.spotify.com/embed/track/' + url.pathname.split('/').filter(Boolean).at(-1);
    case 'Apple Music': {
      const embed = new URL(url.pathname, 'https://embed.music.apple.com');
      const song = url.searchParams.get('i');
      if (song) embed.searchParams.set('i', song);
      return embed.href;
    }
    case 'SoundCloud':
      return 'https://w.soundcloud.com/player/?' + new URLSearchParams({ url: url.href, auto_play: 'false' });
    case 'YouTube':
      return 'https://www.youtube.com/embed/' + youtubeId(url);
  }
}
