import type { Service } from './music';

const platformIcons: Record<Service, string> = {
  Spotify: 'M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20ZM7 15c3.4-1 6.7-.7 9.6 1a.8.8 0 0 1-.8 1.4c-2.5-1.5-5.4-1.8-8.4-.9a.8.8 0 0 1-.4-1.5Zm-.7-3.2c3.9-1.2 8.4-.8 11.6 1.2a.95.95 0 0 1-1 1.6c-2.8-1.7-6.6-2.1-10.1-1a.95.95 0 0 1-.5-1.8Zm-.5-3.5c4.5-1.3 9.7-.9 13.4 1.3a1.1 1.1 0 1 1-1.1 1.9C15 9.6 10.3 9.2 6.4 10.4a1.1 1.1 0 1 1-.6-2.1Z',
  'Apple Music': 'M3 7a4 4 0 0 1 4-4h10a4 4 0 0 1 4 4v10a4 4 0 0 1-4 4H7a4 4 0 0 1-4-4V7Zm13.5-.4-6 1.4v6.3c-1.5-.3-3.3.5-3.3 1.8 0 1 1 1.5 2.1 1.3 1.4-.2 2.3-1 2.3-2.2V10l3.8-.9v4.1c-1.5-.3-3.3.5-3.3 1.8 0 1 1 1.5 2.1 1.3 1.4-.2 2.3-1 2.3-2.2V6.6Z',
  SoundCloud: 'M2 12h1v4H2zm2-2h1v7H4zm2-1h1v8H6zm2-1h1v9H8zm2-1a5.5 5.5 0 0 1 8.6 4.4 2.9 2.9 0 1 1 .7 5.6H10Z',
  YouTube: 'M21.6 7.1a2.6 2.6 0 0 0-1.8-1.9C18 4.8 12 4.8 12 4.8s-6 0-7.8.4a2.6 2.6 0 0 0-1.8 1.9 27 27 0 0 0 0 9.8 2.6 2.6 0 0 0 1.8 1.9c1.8.4 7.8.4 7.8.4s6 0 7.8-.4a2.6 2.6 0 0 0 1.8-1.9 27 27 0 0 0 0-9.8ZM10 15.5v-7l6 3.5-6 3.5Z',
};

export function PlatformIcon({ service, decorative = false }: { service: Service; decorative?: boolean }) {
  return <svg width="16" height="16" viewBox="0 0 24 24" role={decorative ? undefined : 'img'}
    aria-label={decorative ? undefined : service} aria-hidden={decorative || undefined}>
    {!decorative && <title>{service}</title>}
    <path fill="currentColor" fillRule="evenodd" d={platformIcons[service]} />
  </svg>;
}
