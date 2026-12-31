import { createClient } from '@supabase/supabase-js';
import fs from 'fs';
import path from 'path';

const supabase = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_KEY);

// Učitava riječi iz api/search.txt u memoriju jednom prilikom pokretanja
let cachedDictionary = null;

function getDictionaryWords() {
  if (cachedDictionary) return cachedDictionary;
  try {
    const filePath = path.join(process.cwd(), 'api', 'search.txt');
    if (fs.existsSync(filePath)) {
      const content = fs.readFileSync(filePath, 'utf-8');
      cachedDictionary = content
        .split(/\r?\n/)
        .map(w => w.trim())
        .filter(w => w.length > 0);
      return cachedDictionary;
    }
  } catch (err) {
    console.error("Error reading api/search.txt:", err);
  }
  return [];
}

function formatBreadcrumb(rawUrl) {
  try {
    const u = new URL(rawUrl);
    const parts = u.pathname.split('/').filter(Boolean);
    return parts.length > 0 ? `${u.origin} › ${parts[0]}` : u.origin;
  } catch {
    return rawUrl;
  }
}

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

  const lowerQuery = query.toLowerCase();

  // 1. Pretraga u vašoj Supabase bazi (indeksirane stranice iz index.txt)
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

  // 2. Pretraga u vašem api/search.txt rječniku riječi!
  const dictionary = getDictionaryWords();
  
  // Pronalazi točno podudaranje i riječi koje počinju tim pojmom (npr. "hello", "hellos"...)
  const exactMatch = dictionary.find(w => w.toLowerCase() === lowerQuery);
  const prefixMatches = dictionary
    .filter(w => w.toLowerCase().startsWith(lowerQuery) && w.toLowerCase() !== lowerQuery)
    .slice(0, 6);

  const matchedWords = exactMatch ? [exactMatch, ...prefixMatches] : prefixMatches;

  // Za svaku pronađenu riječ iz api/search.txt stvara čist rezultat i po želji povlači kratki opis
  for (const word of matchedWords) {
    const capitalized = word.charAt(0).toUpperCase() + word.slice(1);
    const wikiUrl = `https://wikipedia.org{encodeURIComponent(capitalized)}`;

    if (!results.some(r => r.url === wikiUrl)) {
      let snippetText = `CasualSearch Dictionary & Encyclopedia entry for "${word}". Click to read the full article and definition.`;

      // Za prvu (glavnu) riječ povuci stvarni uvodni odlomak u milisekundi!
      if (word.toLowerCase() === lowerQuery) {
        try {
          const summaryRes = await fetch(
            `https://wikipedia.org{encodeURIComponent(capitalized)}`,
            { headers: { 'User-Agent': 'CasualSearchBot/1.0' } }
          );
          if (summaryRes.ok) {
            const summaryData = await summaryRes.json();
            if (summaryData.extract) {
              snippetText = summaryData.extract.slice(0, 185) + "...";
            }
          }
        } catch (e) {
          // Ako ne uspije, ostaje osnovni opis
        }
      }

      results.push({
        url: wikiUrl,
        site_name: "Wikipedia",
        breadcrumb: "https://wikipedia.org › wiki",
        title: capitalized,
        snippet: snippetText
      });
    }
  }

  return res.status(200).json({
    engine: "CasualSearch",
    query: query,
    total_results: results.length,
    results: results
  });
}
