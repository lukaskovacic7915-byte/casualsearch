import { createClient } from '@supabase/supabase-js';
import fs from 'fs';
import path from 'path';

const supabase = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_KEY);

// Funkcija koja čita api/index.txt i pretvara svaki red u ispravan URL
function getUrlsFromFile() {
  try {
    const filePath = path.join(process.cwd(), 'api', 'index.txt');
    const fileContent = fs.readFileSync(filePath, 'utf-8');

    return fileContent
      .split(/\r?\n/)                     // Dijeli tekst po redovima
      .map(line => line.trim())           // Briše suvišne razmake
      .filter(line => line.length > 0 && !line.startsWith('#')) // Ignorira prazne redove i komentare (#)
      .map(line => line.startsWith('http://') || line.startsWith('https://') ? line : `https://${line}`);
  } catch (err) {
    console.error("Error reading index.txt:", err);
    return ["https://wikipedia.org"];
  }
}

async function indexSingleUrl(url) {
  try {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 4000);

    const response = await fetch(url, {
      signal: controller.signal,
      headers: {
        'User-Agent': 'Mozilla/5.0 (compatible; CasualSearchBot/1.0; +https://vercel.app)'
      }
    });
    clearTimeout(timeout);

    if (!response.ok) return { url, status: `HTTP ${response.status}`, links: [] };

    const html = await response.text();

    const titleMatch = html.match(/<title[^>]*>([^<]+)<\/title>/i);
    const title = titleMatch ? titleMatch[1].trim() : url;

    const descMatch = html.match(/<meta[^>]*name=["']description["'][^>]*content=["']([^"']+)["']/i);
    const metaDesc = descMatch ? descMatch[1].trim() + " - " : "";

    const cleanText = metaDesc + html
      .replace(/<script[\s\S]*?<\/script>/gi, '')
      .replace(/<style[\s\S]*?<\/style>/gi, '')
      .replace(/<[^>]+>/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 8000);

    const { error } = await supabase
      .from('web_index')
      .upsert({ url: url, title: title, content: cleanText }, { onConflict: 'url' });

    if (error) return { url, status: error.message, links: [] };

    const linkMatches = [...html.matchAll(/href="(https:\/\/[^"#?]+)"/g)];
    const foundLinks = [...new Set(linkMatches.map(m => m[1]))].slice(0, 5);

    return { url, title, status: "Indexed", links: foundLinks };
  } catch (err) {
    return { url, status: "Skipped (timeout or blocked)", links: [] };
  }
}

export default async function handler(req, res) {
  if (req.query.secret !== process.env.CRON_SECRET) {
    return res.status(401).json({ error: "Unauthorized" });
  }

  // Ako pošaljete ?url=..., indeksira samo tu stranicu; inače čita sve iz api/index.txt!
  const urlsToCrawl = req.query.url ? [req.query.url] : getUrlsFromFile();

  const results = await Promise.all(urlsToCrawl.map(url => indexSingleUrl(url)));
  const discoveredLinks = [...new Set(results.flatMap(r => r.links))].slice(0, 15);

  return res.status(200).json({
    summary: {
      source: req.query.url ? "Single URL parameter" : "api/index.txt",
      total_processed: results.length,
      successfully_indexed: results.filter(r => r.status === "Indexed").length
    },
    details: results.map(({ url, title, status }) => ({ url, title, status })),
    next_discovered_links: discoveredLinks
  });
}
