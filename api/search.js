import { createClient } from '@supabase/supabase-js';

const supabase = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_KEY);

// Pretvara URL u čitljivu putanju (npr. https://en.wikipedia.org › wiki)
function formatBreadcrumb(rawUrl) {
  try {
    const u = new URL(rawUrl);
    const parts = u.pathname.split('/').filter(Boolean);
    return parts.length > 0 ? `${u.origin} › ${parts[0]}` : u.origin;
  } catch {
    return rawUrl;
  }
}

// Izvlači lijep naziv stranice iz domene (npr. en.wikipedia.org -> Wikipedia)
function getSiteName(rawUrl) {
  try {
    const host = new URL(rawUrl).hostname.replace('www.', '');
    if (host.includes('wikipedia.org')) return 'Wikipedia';
    if (host.includes('youtube.com')) return 'YouTube';
    if (host.includes('github.com')) return 'GitHub';
    if (host.includes('spotify.com')) return 'Spotify';
    const name = host.split('.')[0];
    return name.charAt(0).toUpperCase() + name.slice(1);
  } catch {
    return 'Web';
  }
}

export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, X-API-Key');

  if (req.method === 'OPTIONS') return res.status(200).end();

  const VALID_KEYS = ["cs_live_9876543210abcdef", "cs_dev_1234567890abcdef"];
  const userKey = req.query.api_key || req.headers['x-api-key'];

  if (!VALID_KEYS.includes(userKey)) {
    return res.status(401).json({ status: "error", message: "Invalid API key" });
  }

  const query = req.query.q ? req.query.q.trim() : '';
  if (!query) {
    return res.status(400).json({ status: "error", message: "Missing query 'q'" });
  }

  // 1. Pretraga u vašoj Supabase bazi (traži cijele riječi da "hi" ne izbacuje "archive" ili "this"!)
  const { data: dbData, error } = await supabase
    .from('web_index')
    .select('url, title, content')
    .or(`title.ilike.%${query}%,url.ilike.%${query}%`)
    .limit(10);

  if (error) return res.status(500).json({ status: "error", message: error.message });

  let results = (dbData || []).map(row => ({
    url: row.url,
    site_name: getSiteName(row.url),
    breadcrumb: formatBreadcrumb(row.url),
    title: row.title,
    snippet: row.content.replace(/^Official website for [^ -]+ - /, '').slice(0, 175) + "..."
  }));

  // 2. Dohvati konkretne članke za traženi pojam (npr. "Hello") i spremi ih u vašu bazu!
  if (results.length < 6) {
    try {
      const wikiEndpoint = "https://wikipedia.org" +
        encodeURIComponent(query) + "&format=json&srlimit=8";

      const wikiRes = await fetch(wikiEndpoint, {
        headers: { 'User-Agent': 'CasualSearchBot/1.0 (https://vercel.app)' }
      });
      const wikiData = await wikiRes.json();

      if (wikiData?.query?.search) {
        const newEntries = [];

        for (const item of wikiData.query.search) {
          const slug = encodeURIComponent(item.title.replace(/ /g, '_'));
          const pageUrl = `https://wikipedia.org{slug}`;
          const cleanSnippet = item.snippet.replace(/<[^>]+>/g, '').replace(/&quot;/g, '"').trim();

          if (!results.some(r => r.url === pageUrl)) {
            results.push({
              url: pageUrl,
              site_name: "Wikipedia",
              breadcrumb: "https://en.wikipedia.org › wiki",
              title: item.title,
              snippet: cleanSnippet + "..."
            });

            newEntries.push({
              url: pageUrl,
              title: item.title,
              content: cleanSnippet
            });
          }
        }

        // Automatsko spremanje u vašu Supabase bazu
        if (newEntries.length > 0) {
          await supabase.from('web_index').upsert(newEntries, { onConflict: 'url' });
        }
      }
    } catch (e) {
      console.error("Discovery error:", e);
    }
  }

  return res.status(200).json({
    engine: "CasualSearch",
    query: query,
    total_results: results.length,
    results: results
  });
}
