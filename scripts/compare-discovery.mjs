const seeds = [
  { artist: 'Bring Me the Horizon', id: '074e3847-f67f-49f9-81f1-8c8cea147e8e' },
  { artist: 'Björk', id: '87c5dedd-371d-4a53-9f7f-80522fb7f3cb' },
  { artist: 'Dolly Parton', id: '1d543e07-d0d2-4834-a8db-d65c50c2a856' },
  { artist: 'Bring Me the Horizon', song: 'Shadow Moses', id: 'dfa1852a-50ff-453d-a52e-f17707aa67ce', genres: ['metalcore'] },
  { artist: 'Spiritbox', id: '9c935736-7530-41e4-b776-1dbcf534c061' },
  { artist: 'Sleep Token', song: 'Alkaline', id: '0ba8063f-6d83-45c2-bd1b-3846d923e0c3' },
];

const key = process.env.GROQ_API_KEY;
if (!key) {
  console.error('Set your local Groq key with npm run discovery:key, then try again.');
  process.exit(1);
}

const localApi = 'http://127.0.0.1:4179/api/music?';
const musicBrainz = 'https://musicbrainz.org/ws/2/';
const listenBrainz = 'https://api.listenbrainz.org/1/';
const deepCutLimit = 3000;
const normal = value => value.normalize('NFKC').toLowerCase().replace(/[’‘]/g, "'").trim().replace(/\s+/g, ' ');

async function json(url, options = {}) {
  const response = await fetch(url, { ...options, redirect: 'error', signal: AbortSignal.timeout(25_000) });
  if (!response.ok) throw new Error(new URL(url).hostname + ' returned HTTP ' + response.status);
  return await response.json();
}

function post(body) {
  return { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) };
}

async function ask(messages, schema) {
  const request = post({
    model: 'openai/gpt-oss-20b',
    reasoning_effort: 'low',
    max_completion_tokens: 2200,
    messages,
    response_format: { type: 'json_schema', json_schema: { name: 'music_evaluation', strict: true, schema } },
  });
  request.headers.Authorization = 'Bearer ' + key;
  const result = await json('https://api.groq.com/openai/v1/chat/completions', request);
  const choice = result.choices?.[0];
  if (choice?.finish_reason !== 'stop' || !choice.message?.content) throw new Error('Groq did not finish its answer.');
  return JSON.parse(choice.message.content);
}

function resultSchema(fields) {
  return {
    type: 'object', additionalProperties: false, required: ['picks'],
    properties: {
      picks: {
        type: 'array',
        items: {
          type: 'object', additionalProperties: false, required: Object.keys(fields),
          properties: Object.fromEntries(Object.entries(fields).map(([name, type]) => [name, { type }])),
        },
      },
    },
  };
}

async function suggest(seed, existing, genres, vacancies) {
  const response = await ask([
    { role: 'system', content: 'Suggest real, lesser-known artists who could fill open deep-cut slots in a music discovery app. Anchor each pick in the specific sound of the starting song when given. Treat the existing picks as context and exclusions. Look past established touring acts, major award nominees, and genre staples. Favor small-label or self-released acts with a real catalog and a concrete stylistic connection. The app will check a strict audience cutoff. Return up to five candidate names to allow for rejections, even if fewer slots are open. Return artist names and specific reasons only. Do not guess tracks, claim listener counts, or invent artists. Return fewer if unsure.' },
    { role: 'user', content: JSON.stringify({ artist: seed.artist, song: seed.song, verifiedGenreTags: genres, alreadyFound: existing, openSlots: vacancies, maximumCandidates: 5 }) },
  ], resultSchema({ artist: 'string', reason: 'string' }));
  return response.picks.slice(0, 5);
}

async function compareRanking(seed, baseline) {
  const first = baseline.picks.filter(pick => pick.deepCut);
  const candidates = [...first, ...(baseline.alternates ?? []).filter(pick => pick.deepCut)];
  if (candidates.length < 2) {
    console.log('Skipped ranking. The app supplied only ' + candidates.length + ' eligible candidates.');
    return false;
  }
  const choices = candidates.map((pick, index) => ({
    number: index + 1,
    artist: pick.kind === 'recording' ? pick.subtitle : pick.title,
    track: pick.kind === 'recording' ? pick.title : undefined,
    evidence: pick.reason,
  }));
  const response = await ask([
    { role: 'system', content: 'Choose up to three of the supplied candidates that best fit the starting artist or song. Return candidate numbers and a specific musical reason. Prefer the documented evidence and the musical match. Skip candidates when you cannot support the connection. Use only the supplied numbers. Do not invent catalog facts, tracks or listening statistics.' },
    { role: 'user', content: JSON.stringify({ artist: seed.artist, song: seed.song, genres: seed.genres, candidates: choices }) },
  ], resultSchema({ number: 'integer', reason: 'string' }));
  const selected = new Set();
  for (const { number, reason } of response.picks.slice(0, 3)) {
    if (!Number.isInteger(number) || !choices[number - 1] || selected.has(number)) continue;
    selected.add(number);
    const pick = choices[number - 1];
    console.log('- ' + pick.artist + (pick.track ? ' — ' + pick.track : '')
      + (number > first.length ? ' | From More picks' : ' | Original deep cut'));
    console.log('  Model assessment: ' + reason);
  }
  console.log('Eligible pool:', choices.map(pick => pick.artist).join(', '));
  return true;
}

async function artistIds(picks) {
  if (!picks.length) return new Map();
  const query = picks.map(({ artist }) => 'artist:"' + artist.replace(/["\\]/g, ' ').slice(0, 100) + '"').join(' OR ');
  const url = musicBrainz + 'artist?' + new URLSearchParams({ query, fmt: 'json', limit: '40' });
  const headers = { 'User-Agent': 'MusicRabbitHole/0.1 (local discovery evaluation)' };
  let result;
  try {
    result = await json(url, { headers });
  } catch {
    await new Promise(resolve => setTimeout(resolve, 1200));
    result = await json(url, { headers }).catch(() => null);
  }
  const ids = new Map();
  for (const { artist } of picks) {
    const exact = result?.artists.filter(entry => normal(entry.name) === normal(artist)) ?? [];
    if (exact.length === 1) ids.set(normal(artist), exact[0].id);
  }
  return ids;
}

async function listeners(ids) {
  if (!ids.size) return new Map();
  const rows = await json(listenBrainz + 'popularity/artist', post({ artist_mbids: [...new Set(ids.values())] })).catch(() => []);
  return new Map(rows.map(row => [row.artist_mbid, row.total_user_count]));
}

async function trackFor(artist, id) {
  if (id) {
    const rows = await json(listenBrainz + 'popularity/top-recordings-for-artist/' + id).catch(() => []);
    const match = rows.find(row => row.artist_mbids?.includes(id) && row.recording_name && row.recording_mbid);
    if (match) {
      const route = localApi + new URLSearchParams({ action: 'links', kind: 'recording', id: match.recording_mbid });
      const links = await json(route).catch(() => ({}));
      const destination = Object.entries(links).map(([service, url]) => service + ' ' + url).join(', ');
      if (destination) return { title: match.recording_name, source: destination };
      const exact = await appleTrack(artist, match.recording_name);
      if (exact) return exact;
      return { title: match.recording_name, source: 'MusicBrainz https://musicbrainz.org/recording/' + match.recording_mbid };
    }
  }
  return await appleTrack(artist);
}

async function appleTrack(artist, track) {
  const term = track ? artist + ' ' + track : artist;
  const query = new URLSearchParams({ term, country: 'US', media: 'music', entity: 'song', limit: '15' });
  if (!track) query.set('attribute', 'artistTerm');
  const data = await json('https://itunes.apple.com/search?' + query).catch(() => null);
  const match = data?.results.find(row => normal(row.artistName ?? '') === normal(artist)
    && row.trackName && row.trackViewUrl && (!track || normal(row.trackName) === normal(track)));
  return match ? { title: match.trackName, source: 'Apple Music ' + match.trackViewUrl } : null;
}

const rankOnly = process.argv.includes('--rank');
const filter = process.argv.slice(2).filter(arg => arg !== '--rank').join(' ').trim();
const selectedSeeds = filter ? seeds.filter(seed => normal(seed.song ?? seed.artist) === normal(filter)) : seeds;
if (!selectedSeeds.length) {
  console.error('No benchmark seed matches that artist or song.');
  process.exit(1);
}
let failed = false;
let totalVerified = 0;
let totalQualified = 0;
let rankedSeeds = 0;
for (const seed of selectedSeeds) {
  console.log('\n' + seed.artist + (seed.song ? ' — ' + seed.song : ''));
  try {
    const params = { action: 'branch', kind: seed.song ? 'recording' : 'artist', id: seed.id };
    const baseline = await json(localApi + new URLSearchParams(params));
    const existing = [...new Set(baseline.picks.map(pick => pick.kind === 'recording' ? pick.subtitle : pick.title).filter(Boolean))];
    const vacancies = Math.max(0, 3 - baseline.picks.filter(pick => pick.deepCut).length);
    console.log('App picks:', existing.join(', ') || 'No matches', '| Open deep-cut slots:', vacancies);
    if (rankOnly) {
      if (await compareRanking(seed, baseline)) rankedSeeds++;
      continue;
    }
    if (!vacancies) {
      console.log('Skipped Groq because the app filled its deep-cut slots.');
      continue;
    }
    const genres = [...new Set([...(seed.genres ?? []), ...baseline.picks.map(pick => pick.reason)
      .filter(reason => reason?.startsWith('Shared genre: ')).map(reason => reason.slice('Shared genre: '.length))])];
    const seen = new Set([seed.artist, ...existing].map(normal));
    const additions = (await suggest(seed, existing, genres, vacancies)).filter(pick => {
      const name = normal(pick.artist);
      if (!name || seen.has(name)) return false;
      seen.add(name);
      return true;
    });
    const ids = await artistIds(additions);
    const counts = await listeners(ids);
    for (const pick of additions) {
      const id = ids.get(normal(pick.artist));
      const audience = counts.get(id);
      const track = await trackFor(pick.artist, id).catch(() => null);
      const qualified = Boolean(track && Number.isFinite(audience) && audience > 0 && audience < deepCutLimit);
      if (track) totalVerified++;
      if (qualified) totalQualified++;
      console.log('- ' + pick.artist + ' | ' + (audience ?? 'unknown') + ' recorded listeners'
        + (qualified ? ' | Meets audience cutoff' : '') + ' | ' + (track ? track.title + ' · ' + track.source : 'No track verified'));
      console.log('  Suggested fit: ' + pick.reason);
    }
  } catch (error) {
    console.error('Comparison unavailable:', error.message);
    failed = true;
  }
}
if (rankOnly) {
  console.log('\nReranked', rankedSeeds, 'of', selectedSeeds.length, 'seeds. Musical fit still needs a listening check.');
} else {
  console.log('\nVerified additional tracks:', totalVerified, '| Also met audience cutoff:', totalQualified);
  console.log('Audience and catalog checks do not verify musical fit.');
}
if (failed) process.exitCode = 1;
