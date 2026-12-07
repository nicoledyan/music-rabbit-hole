import { useEffect, useRef, useState } from 'react';

type Controller = {
  addListener(event: 'ready', listener: () => void): void;
  play(): void;
  destroy(): void;
};
type SpotifyApi = {
  createController(element: HTMLElement, options: { uri: string; width: string; height: number },
    callback: (controller: Controller) => void): void;
};

let sdk: Promise<SpotifyApi> | undefined;
function spotifyApi() {
  sdk ??= new Promise<SpotifyApi>((resolve, reject) => {
    const page = window as Window & { onSpotifyIframeApiReady?: (api: SpotifyApi) => void };
    const script = document.createElement('script');
    const fail = () => { clearTimeout(timer); script.remove(); reject(new Error('Spotify API unavailable')); };
    const timer = window.setTimeout(fail, 3500);
    page.onSpotifyIframeApiReady = api => { clearTimeout(timer); resolve(api); };
    script.onerror = fail;
    script.src = 'https://open.spotify.com/embed/iframe-api/v1';
    document.head.append(script);
  }).catch(error => { sdk = undefined; throw error; });
  return sdk;
}

export function SpotifyFrame({ url, title }: { url: string; title: string }) {
  const host = useRef<HTMLDivElement>(null);
  const [fallback, setFallback] = useState(false);
  useEffect(() => {
    let active = true;
    let controller: Controller | undefined;
    const container = host.current;
    if (!container) return;
    const placeholder = document.createElement('div');
    container.append(placeholder);
    const timer = window.setTimeout(() => { if (active) setFallback(true); }, 5500);
    void spotifyApi().then(api => {
      if (!active) return;
      const id = new URL(url).pathname.split('/').filter(Boolean).at(-1);
      api.createController(placeholder, { uri: 'spotify:track:' + id, width: '100%', height: 152 }, player => {
        if (!active) { player.destroy(); return; }
        controller = player;
        const frame = container.querySelector('iframe');
        if (frame) frame.title = title;
        player.addListener('ready', () => {
          if (!active) return;
          clearTimeout(timer);
          player.play();
        });
      });
    }).catch(() => { if (active) setFallback(true); });
    return () => {
      active = false;
      clearTimeout(timer);
      controller?.destroy();
      container.replaceChildren();
    };
  }, [url, title, fallback]);

  return fallback
    ? <iframe title={title} src={url} allow="autoplay; clipboard-write; encrypted-media; fullscreen; picture-in-picture"
      allowFullScreen referrerPolicy="strict-origin-when-cross-origin" />
    : <div ref={host} className="spotify-frame" aria-label={title} />;
}
