import { createClient } from '@supabase/supabase-js';
import fs from 'fs';
import path from 'path';

const supabase = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_KEY);

// Sigurnosni rezervni popis ako Vercel ne zapakira index.txt
const FALLBACK_URLS = [
  "https://wikipedia.org", "https://github.com", "https://youtube.com",
  "https://spotify.com", "https://google.com", "https://google.com",
  "https://google.com", "https://facebook.com", "https://archive.org",
  "https://roblox.com", "https://discord.com", "https://microsoft.com",
  "https://chatgpt.com", "https://google.com", "https://reuters.com",
  "https://msn.com", "https://instagram.com", "https://x.com",
  "https://tiktok.com", "https://reddit.com", "https://linkedin.com",
  "https://google.com", "https://google.com", "https://zoom.us",
  "https://amazon.com", "https://booking.com", "https://netflix.com",
  "https://spotify.com", "https://canva.com"
];

function getUrlsFromFile() {
  try {
    const filePath = path.join(process.cwd(), 'api', 'index.txt');
    if (!fs.existsSync(filePath)) return FALLBACK_URLS;
    
    const fileContent = fs.readFileSync(filePath, 'utf-8');
    const urls = fileContent
      .split(/\r?\n/)
      .map(line => line.trim())
      .filter(line => line.length > 0 && !line.startsWith('#'))
      .map(line => line.startsWith('http://') || line.startsWith('https://') ? line : `https://${line}`);
      
    return urls.length > 0 ? urls : FALLBACK_URLS;
  } catch (err) {
    return FALLBACK_URLS;
  }
}

async function indexSingleUrl(url) {
  const domainName = new URL(url).hostname.replace('www.', '');
  const defaultTitle = domainName.charAt(0).toUpperCase() + domainName.slice(1);

  try {
    // Strogi timeout od 2.5 sekunde da Vercel nikad ne prekine cijelu skriptu!
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 2500);

    const response = await fetch(url, {
      signal: controller.signal,
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0.0.0 Safari/537.36'
      }
    });
    clearTimeout(timeout);

    const html = await response.text();
    const titleMatch = html.match(/<title[^>]*>([^<]+)<\/title>/i);
    let title = titleMatch ? titleMatch[1].trim() : defaultTitle;

    if (!response.ok || title.toLowerCase().includes('just a moment') || title.toLowerCase().includes('access denied')) {
      title = defaultTitle;
    }

    const descMatch = html.match(/<meta[^>]*name=["']description["'][^>]*content=["']([^"']+)["']/i) ||
                      html.match(/<meta[^>]*property=["']og:description["'][^>]*content=["']([^"']+)["']/i);
    const metaDesc = descMatch ? descMatch[1].trim() : `Official website for ${domainName}`;

    const cleanText = metaDesc + " - " + html
      .replace(/<script[\s\S]*?<\/script>/gi, '')
      .replace(/<style[\s\S]*?<\/style>/gi, '')
      .replace(/<[^>]+>/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 5000);

    const { error } = await supabase
      .from('web_index')
      .upsert({ url: url, title: title, content: cleanText }, { onConflict: 'url' });

    if (error) return { url, status: "DB Error: " + error.message };
    return { url, title, status: "Indexed" };

  } catch (err) {
    // Ako stranica ne odgovori unutar 2.5 sekunde, spremi je po nazivu domene
    const { error } = await supabase
      .from('web_index')
      .upsert({ url: url, title: defaultTitle, content: `Official website and service: ${domainName}` }, { onConflict: 'url' });

    if (error) return { url, status: "DB Error: " + error.message };
    return { url, title: defaultTitle, status: "Indexed (Fast fallback)" };
  }
}

export default async function handler(req, res) {
  try {
    if (req.query.secret !== process.env.CRON_SECRET) {
      return res.status(401).json({ error: "Unauthorized - check CRON_SECRET" });
    }

    const urlsToCrawl = req.query.url ? [req.query.url] : getUrlsFromFile();
    const results = await Promise.all(urlsToCrawl.map(url => indexSingleUrl(url)));

    return res.status(200).json({
      total_processed: results.length,
      successfully_indexed: results.filter(r => r.status.startsWith("Indexed")).length,
      details: results
    });
  } catch (fatalError) {
    return res.status(500).json({ error: fatalError.message });
  }
}
