import { useEffect, useRef } from 'react';

type StateListener = (event: { data: number }) => void;
type YouTubeApi = {
  Player: new (frame: HTMLIFrameElement, options: { events: { onStateChange: StateListener } }) => {
    removeEventListener(event: 'onStateChange', listener: StateListener): void;
  };
};

let apiPromise: Promise<YouTubeApi> | undefined;
function loadYouTube() {
  const page = window as Window & { YT?: YouTubeApi; onYouTubeIframeAPIReady?: () => void };
  if (page.YT?.Player) return Promise.resolve(page.YT);
  apiPromise ??= new Promise<YouTubeApi>((resolve, reject) => {
    const script = document.createElement('script');
    const fail = () => { clearTimeout(timer); script.remove(); reject(new Error('YouTube API unavailable')); };
    const timer = window.setTimeout(fail, 12_000);
    page.onYouTubeIframeAPIReady = () => {
      if (!page.YT?.Player) return fail();
      clearTimeout(timer);
      resolve(page.YT);
    };
    script.onerror = fail;
    script.src = 'https://www.youtube.com/iframe_api';
    document.head.append(script);
  }).catch(error => { apiPromise = undefined; throw error; });
  return apiPromise;
}

export function YouTubeQueueFrame({ url, title, onEnded }: {
  url: string;
  title: string;
  onEnded: () => void;
}) {
  const frame = useRef<HTMLIFrameElement>(null);
  const ending = useRef(onEnded);
  useEffect(() => { ending.current = onEnded; }, [onEnded]);
  useEffect(() => {
    let active = true;
    let player: InstanceType<YouTubeApi['Player']> | undefined;
    const handleState: StateListener = event => {
      if (active && event.data === 0) ending.current();
    };
    void loadYouTube().then(api => {
      if (active && frame.current) player = new api.Player(frame.current, { events: { onStateChange: handleState } });
    }).catch(() => {});
    return () => {
      active = false;
      player?.removeEventListener('onStateChange', handleState);
    };
  }, [url]);
  const source = new URL(url);
  source.searchParams.set('enablejsapi', '1');
  source.searchParams.set('origin', window.location.origin);
  source.searchParams.set('autoplay', '1');
  return <iframe ref={frame} title={title} src={source.href} allow="autoplay; encrypted-media; picture-in-picture"
    allowFullScreen referrerPolicy="strict-origin-when-cross-origin" />;
}
