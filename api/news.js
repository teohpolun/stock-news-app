// Vercel 函数：代为抓取 Google News RSS（浏览器直接抓会被 CORS 挡住）
const EDITIONS = {
  zh: 'hl=zh-CN&gl=CN&ceid=CN:zh-Hans',
  en: 'hl=en-MY&gl=MY&ceid=MY:en',
};

const decode = (s = '') => s
  .replace(/<!\[CDATA\[|\]\]>/g, '')
  .replace(/&lt;/g, '<').replace(/&gt;/g, '>')
  .replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'")
  .replace(/&amp;/g, '&');

export default async function handler(req, res) {
  const q = String(req.query.q || '').slice(0, 200);
  if (!q) return res.status(400).json({ error: 'missing q' });
  const edition = EDITIONS[req.query.lang] || EDITIONS.zh;
  const url = `https://news.google.com/rss/search?q=${encodeURIComponent(q + ' when:7d')}&${edition}`;
  try {
    const r = await fetch(url);
    if (!r.ok) throw new Error(r.status);
    const xml = await r.text();
    const items = [...xml.matchAll(/<item>([\s\S]*?)<\/item>/g)].map(([, b]) => {
      const tag = (n) => decode(b.match(new RegExp(`<${n}[^>]*>([\\s\\S]*?)</${n}>`))?.[1]);
      const source = tag('source');
      return {
        title: tag('title').replace(` - ${source}`, ''),
        link: tag('link'),
        source,
        time: Date.parse(tag('pubDate')) || 0,
      };
    }).sort((a, b) => b.time - a.time).slice(0, 40);
    res.setHeader('Cache-Control', 's-maxage=60');
    res.json({ items });
  } catch {
    res.status(502).json({ error: 'fetch failed' });
  }
}
