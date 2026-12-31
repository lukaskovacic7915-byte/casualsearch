import { createClient } from '@supabase/supabase-js';

const supabase = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_KEY);

export default async function handler(req, res) {
  // Dozvoljava vašoj stranici (casualsearch.vercel.app) da povlači podatke
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, X-API-Key');

  if (req.method === 'OPTIONS') {
    return res.status(200).end();
  }

  // Vaši vlastiti API ključevi za CasualSearch
  const VALID_KEYS = [
    "cs_live_9876543210abcdef",
    "cs_dev_1234567890abcdef"
  ];

  const userKey = req.query.api_key || req.headers['x-api-key'];

  if (!VALID_KEYS.includes(userKey)) {
    return res.status(401).json({
      status: "error",
      message: "Invalid or missing CasualSearch API key."
    });
  }

  const query = req.query.q ? req.query.q.trim() : '';
  if (!query) {
    return res.status(400).json({
      status: "error",
      message: "Missing search query parameter 'q'."
    });
  }

  // Pretraga po naslovu, URL-u i sadržaju u vašoj Supabase bazi
  const { data, error } = await supabase
    .from('web_index')
    .select('url, title, content')
    .or(`title.ilike.%${query}%,content.ilike.%${query}%,url.ilike.%${query}%`)
    .limit(20);

  if (error) {
    return res.status(500).json({ status: "error", message: error.message });
  }

  // Sortiranje: rezultati koji imaju traženi pojam u naslovu idu prvi!
  const lowerQuery = query.toLowerCase();
  const sortedData = data.sort((a, b) => {
    const aInTitle = a.title.toLowerCase().includes(lowerQuery) ? 1 : 0;
    const bInTitle = b.title.toLowerCase().includes(lowerQuery) ? 1 : 0;
    return bInTitle - aInTitle;
  });

  const results = sortedData.map(row => ({
    url: row.url,
    title: row.title,
    snippet: row.content.slice(0, 180) + "..."
  }));

  return res.status(200).json({
    engine: "CasualSearch Proprietary Index",
    query: query,
    total_results: results.length,
    results: results
  });
}
