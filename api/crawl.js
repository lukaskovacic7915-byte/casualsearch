async function indexSingleUrl(url) {
  try {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 5000);

    const response = await fetch(url, {
      signal: controller.signal,
      headers: {
        // Pretvaramo se da smo pravi Chrome preglednik na Windowsima
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
        'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
        'Accept-Language': 'en-US,en;q=0.9'
      }
    });
    clearTimeout(timeout);

    const html = await response.text();

    // Izvlačenje naslova (<title>) ili izrada naslova iz imena domene ako je blokirano
    const titleMatch = html.match(/<title[^>]*>([^<]+)<\/title>/i);
    const domainName = new URL(url).hostname.replace('www.', '');
    let title = titleMatch ? titleMatch[1].trim() : domainName;

    // Ako stranica vrati blokadu ("Just a moment", "Robot check", "Sign in"), očisti naslov
    if (!response.ok || title.toLowerCase().includes('just a moment') || title.toLowerCase().includes('access denied')) {
      title = domainName.charAt(0).toUpperCase() + domainName.slice(1);
    }

    // Izvlačenje meta opisa (og:description ili description)
    const descMatch = html.match(/<meta[^>]*name=["']description["'][^>]*content=["']([^"']+)["']/i) ||
                      html.match(/<meta[^>]*property=["']og:description["'][^>]*content=["']([^"']+)["']/i);
    const metaDesc = descMatch ? descMatch[1].trim() : `Official website for ${domainName}`;

    // Čišćenje HTML teksta
    let cleanText = metaDesc + " - " + html
      .replace(/<script[\s\S]*?<\/script>/gi, '')
      .replace(/<style[\s\S]*?<\/style>/gi, '')
      .replace(/<[^>]+>/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 8000);

    // Spremi u Supabase bazu (čak i ako je stranica imala zaštitu, sad je u bazi!)
    const { error } = await supabase
      .from('web_index')
      .upsert({ url: url, title: title, content: cleanText }, { onConflict: 'url' });

    if (error) return { url, status: error.message, links: [] };

    const linkMatches = [...html.matchAll(/href="(https:\/\/[^"#?]+)"/g)];
    const foundLinks = [...new Set(linkMatches.map(m => m[1]))].slice(0, 5);

    return { url, title, status: "Indexed", links: foundLinks };
  } catch (err) {
    // Ako stranica skroz odbije vezu (timeout), svejedno je spremi po nazivu domene!
    const domainName = new URL(url).hostname.replace('www.', '');
    const fallbackTitle = domainName.charAt(0).toUpperCase() + domainName.slice(1);
    
    await supabase
      .from('web_index')
      .upsert({ url: url, title: fallbackTitle, content: `Official website and web service: ${domainName} (${url})` }, { onConflict: 'url' });

    return { url, title: fallbackTitle, status: "Indexed (Fallback)", links: [] };
  }
}
