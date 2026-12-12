// Wikidata P2850 identifies an Apple Music artist, P434 a MusicBrainz artist.
export async function wikidataArtists(ids: string[], userAgent: string) {
  const values = [...new Set(ids.filter(id => /^[1-9]\d{0,19}$/.test(id)))].slice(0, 10);
  const matches = new Map<string, string>();
  if (!values.length) return matches;
  const url = new URL('https://query.wikidata.org/sparql');
  url.searchParams.set('format', 'json');
  url.searchParams.set('query', 'SELECT DISTINCT ?apple ?mb WHERE { VALUES ?apple { '
    + values.map(id => JSON.stringify(id)).join(' ') + ' } ?item wdt:P2850 ?apple; wdt:P434 ?mb. }');
  const response = await fetch(url, {
    headers: { 'User-Agent': userAgent, Accept: 'application/sparql-results+json' },
    signal: AbortSignal.timeout(2500), redirect: 'error',
  });
  if (!response.ok) throw new Error('Wikidata unavailable');
  const rows: { apple: { value: string }; mb: { value: string } }[] = (await response.json()).results.bindings;
  for (const id of values) {
    const found = new Set(rows.filter(row => row.apple.value === id).map(row => row.mb.value));
    const [mb] = found;
    if (found.size === 1 && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(mb)) matches.set(id, mb);
  }
  return matches;
}
