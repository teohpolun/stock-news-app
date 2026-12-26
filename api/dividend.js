// 股息：从 Yahoo Finance 的派息记录算出股息率（非官方接口，仅供参考）
export default async function handler(req, res) {
  const s = String(req.query.s || '');
  if (!/^[A-Z0-9.\-]{1,12}$/i.test(s)) return res.status(400).json({ error: '这类代码没有股息数据' });
  try {
    const r = await fetch(`https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(s)}?range=5y&interval=1mo&events=div`, { headers: { 'User-Agent': 'Mozilla/5.0' } });
    if (!r.ok) throw new Error(r.status);
    const c = (await r.json()).chart.result[0];
    const all = Object.values(c.events?.dividends || {}).map((d) => ({ t: d.date * 1000, amount: d.amount })).sort((a, b) => b.t - a.t);
    const year = 365 * 864e5, now = Date.now();
    const last = all.filter((d) => now - d.t <= year);
    const before = all.filter((d) => now - d.t > year && now - d.t <= 2 * year);
    const sum = (list) => list.reduce((a, d) => a + d.amount, 0);
    const price = c.meta.regularMarketPrice, ttm = sum(last);
    res.setHeader('Cache-Control', 's-maxage=3600');
    res.json({
      symbol: c.meta.symbol, currency: c.meta.currency, price, ttm, count: last.length,
      yieldPct: price ? (ttm / price) * 100 : null, prevTotal: sum(before), history: all.slice(0, 12),
    });
  } catch (e) {
    console.error(e);
    res.status(502).json({ error: '暂时拿不到股息数据' });
  }
}
