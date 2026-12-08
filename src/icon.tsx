export function Icon({ type }: { type: 'arrow' | 'search' | 'headphones' | 'shuffle' | 'play' | 'close' | 'plus' | 'check' | 'up' | 'down' | 'previous' | 'next' | 'external' | 'playlist' | 'more' | 'chevron' | 'share' | 'send' | 'grip' | 'trash' }) {
  const paths = {
    grip: 'M7 5h.01M13 5h.01M7 10h.01M13 10h.01M7 15h.01M13 15h.01',
    trash: 'M3 5h14M7 5V3h6v2M5 5l1 12h8l1-12M8 8v6m4-6v6',
    share: 'M7.5 12.5l5-5M6.5 9l-2 2a3.2 3.2 0 0 0 4.5 4.5l2-2m-2-7 2-2a3.2 3.2 0 0 1 4.5 4.5l-2 2',
    send: 'm3 9 14-6-5 14-2.5-6L3 9Zm6.5 2L17 3',
    arrow: 'M4 10h12m-5-5 5 5-5 5',
    previous: 'M5 5v10m10-10-8 5 8 5Z',
    next: 'M15 5v10M5 5l8 5-8 5Z',
    external: 'M5 15 15 5m-7 0h7v7',
    playlist: 'M3 5h11M3 9h11M3 13h6m6-2v5m0 0-2.5 1.2a1.4 1.4 0 1 1-1-2.6L15 14',
    chevron: 'm5 8 5 5 5-5',
    more: 'M4 10h.01m5.99 0h.01m5.99 0h.01',
    search: 'M14 14l4 4M15 8.5A6.5 6.5 0 1 1 2 8.5a6.5 6.5 0 0 1 13 0Z',
    play: 'M7 4.5 16 10l-9 5.5Z',
    close: 'm5 5 10 10M15 5 5 15',
    plus: 'M4 10h12M10 4v12',
    check: 'm4 10 4 4 8-8',
    up: 'M10 16V4m-5 5 5-5 5 5',
    down: 'M10 4v12m-5-5 5 5 5-5',
    shuffle: 'M3 5h2c4 0 6 10 10 10h2m-3-3 3 3-3 3M3 15h2c1.4 0 2.7-1.5 3.8-3.5m2.5-3C12.5 6.5 13.5 5 15 5h2m-3-3 3 3-3 3',
    headphones: 'M3 11v-1a7 7 0 0 1 14 0v1M3 11h3v6H4a1 1 0 0 1-1-1Zm14 0h-3v6h2a1 1 0 0 0 1-1Z',
  };
  return <svg width="18" height="18" viewBox="0 0 20 20" fill="none" aria-hidden="true">
    <path d={paths[type]} stroke="currentColor" strokeWidth={type === 'grip' ? 2.5 : 1.6} strokeLinecap="round" strokeLinejoin="round" />
  </svg>;
}
