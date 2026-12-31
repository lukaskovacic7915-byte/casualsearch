import { createClient } from '@supabase/supabase-js';

const supabase = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_KEY);

export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, X-API-Key');

  if (req.method === 'OPTIONS') return res.status(200).end();

  // Provjera vašeg API ključa
  const VALID_KEYS = [
    "cs_live_9876543210abcdef",
    "cs_dev_1234567890abcdef"
  ];
  const userKey = req.query.api_key || req.headers['x-api-key'];

  if (!VALID_KEYS.includes(userKey)) {
    return res.status(401).json({ status: "error", message: "Invalid or missing CasualSearch API key." });
  }

  const query = req.query.q ? req.query.q.trim() : '';
  if (!query) {
    return res.status(400).json({ status: "error", message: "Missing search query 'q'." });
  }

  // 1. Pretraga u VAŠOJ Supabase bazi
  const { data: dbData, error } = await supabase
    .from('web_index')
    .select('url, title, content')
    .or(`title.ilike.%${query}%,content.ilike.%${query}%,url.ilike.%${query}%`)
    .limit(15);

  if (error) {
    return res.status(500).json({ status: "error", message: error.message });
  }

  let results = (dbData || []).map(row => ({
    url: row.url,
    title: row.title,
    snippet: row.content.slice(0, 180) + "..."
  }));

  // 2. Ako u bazi ima manje od 5 rezultata za taj pojam, dohvati nove stranice u stvarnom vremenu!
  if (results.length < 5) {
    try {
      const wikiRes = await fetch(
        `https://wikipedia.org{encodeURIComponent(query)}&format=json&srlimit=8`,
        { headers: { 'User-Agent': 'CasualSearchBot/1.0' } }
      );
      const wikiData = await wikiRes.json();

      if (wikiData?.query?.search) {
        const newEntries = [];

        for (const item of wikiData.query.search) {
          const pageUrl = `https://wikipedia.org{encodeURIComponent(item.title.replace(/ /g, '_'))}`;
          const cleanSnippet = item.snippet.replace(/<[^>]+>/g, '').trim();

          // Izbjegni duplikate ako već postoje u rezultatima
          if (!results.some(r => r.url === pageUrl)) {
            results.push({
              url: pageUrl,
              title: `${item.title} - Wikipedia`,
              snippet: cleanSnippet + "..."
            });

            // Pripremi za automatsko spremanje u tvoju bazu!
            newEntries.push({
              url: pageUrl,
              title: `${item.title} - Wikipedia`,
              content: cleanSnippet
            });
          }
        }

        // 3. Automatski spremi novootkrivene stranice u tvoju Supabase bazu za buduće pretrage
        if (newEntries.length > 0) {
          await supabase.from('web_index').upsert(newEntries, { onConflict: 'url' });
        }
      }
    } catch (e) {
      console.error("Live discovery error:", e);
    }
  }

  // Sortiranje: rezultati koji u naslovu imaju traženi pojam idu prvi
  const lowerQuery = query.toLowerCase();
  results.sort((a, b) => {
    const aMatch = a.title.toLowerCase().includes(lowerQuery) ? 1 : 0;
    const bMatch = b.title.toLowerCase().includes(lowerQuery) ? 1 : 0;
    return bMatch - aMatch;
  });

  return res.status(200).json({
    engine: "CasualSearch Proprietary Index",
    query: query,
    total_results: results.length,
    results: results
  });
}
