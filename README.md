# Music Rabbit Hole

Find something new to listen to, starting with an artist or song you love. Follow a recommendation to start a new branch, or choose a previous step to explore another direction.

## Run locally

Requires Node.js 22.12 or later.

```sh
npm ci
npm run dev
```

Open the loopback URL printed by Vite. The local development server runs the same API handler used by Vercel. Search as you type for any artist or song, or use Random artist to sample a live monthly listening chart. The button samples the first 1,000 chart entries exposed by the API and skips recent picks in the current session. Every selection loads live recommendations.

```sh
npm run build
```

This checks the frontend and API types and builds the frontend.

## How it works

- MusicBrainz resolves artist and recording names to stable IDs and supplies direct listening links when available. The Listen menu lists only services with a direct catalog link.
- Similar artists and recordings come from two listening windows. Listening overlap leads the ranking. Shared MusicBrainz tags can strengthen an artist match.
- Recommendations aim for three deep cuts and two established picks. The badge requires fewer than 3,000 recorded listeners for the artist, including in song results, which show at most one track per artist. If a branch is short of strong direct matches, it can include one artist from a seed release’s label with a shared genre or direct listening signal. Artist branches can also fill remaining deep-cut slots with separately labeled MusicBrainz genre matches. Unknown listener counts never earn a badge. Other slots go to the strongest available matches.
- The React app keeps visited branches in memory and restores the last viewed set on backtracking. More picks shows up to five additional candidates from the same lookup. Already know this hides an artist within the session and refills the first list with verified deep cuts when available. Share this rabbit hole copies a link that reopens the trail. View Transitions animate changes in supported browsers. Keyboard interactions and reduced-motion preferences use immediate updates.

- My playlist saves tracks in the current browser. Open Listen to see the player and track choices for an artist, or use Add to playlist on a song pick. Tracks can keep links to different services or no link at all. Supported track links open an in-page provider player. Export to Apple Music directly after connecting, or copy your tracklist and open the Spotify importer in a new tab. The original playlist stays in your browser.

## Local recommendation comparison

With the local preview on port 4179, run `npm run discovery:key` once and then `npm run discovery:compare -- --rank` to compare Groq's ordering of verified candidates. With the key set, the local app also offers **Refine deep cuts** when at least three verified candidates are available. It sends catalog context to Groq, accepts up to eight ranked IDs from the verified list, and leaves the original recommendations accessible. A hosted deployment can enable it with a server-side `GROQ_API_KEY` environment variable.

## Hosting

The Vite frontend and TypeScript API are set up for a single Vercel project. Before a public deployment, set `MUSICBRAINZ_USER_AGENT` to an application name, version, and real contact URL or email. The local handler paces catalog calls within one process. If deploying multiple instances, add shared throttling for MusicBrainz so the app as a whole stays within its limit. No provider keys or user accounts are required.

Catalog metadata comes from the [MusicBrainz API](https://musicbrainz.org/doc/MusicBrainz_API).


### Testing playlist export

Run `npm run dev -- --port 4179 --strictPort` and open `http://127.0.0.1:4179`. Save a few songs and open **My playlist**.

- **Spotify** opens Soundiiz with the tracklist filled in and Spotify selected. Review the tracks and complete the transfer there. The copy option opens TuneMyMusic so you can paste the ordered tracklist if needed. Verify the resulting playlist in Spotify.
- **Apple Music** requires a test listener with an Apple Music subscription. Use the server-side Vercel settings `APPLE_TEAM_ID`, `APPLE_KEY_ID`, and `APPLE_PRIVATE_KEY` (the full PEM). For local testing, put those values in the ignored `.env.playlist.local` file and keep that file private. An extra test deployment origin can be added to the comma-separated `APPLE_MUSIC_ORIGINS` setting. Connect Apple Music, review the available track count, and save. Confirm the name, track order, and any omissions in your Apple Music library.
