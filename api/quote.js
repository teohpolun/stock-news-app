// Yahoo Finance 非官方接口：价格可能有延迟
const UA = { headers: { 'User-Agent': 'Mozilla/5.0' } };
const get = async (url) => {
  const r = await fetch(url, UA);
  if (!r.ok) throw new Error(r.status);
  return r.json();
};

// 名称（如 Maybank）先查成代码（1155.KL）
async function resolve(word) {
  if (/^\^|\.KL$/i.test(word)) return word;
  const { quotes = [] } = await get(`https://query1.finance.yahoo.com/v1/finance/search?q=${encodeURIComponent(word)}&quotesCount=10&newsCount=0`);
  const ok = quotes.filter((x) => ['EQUITY', 'ETF'].includes(x.quoteType) && (x.symbol.endsWith('.KL') || !x.symbol.includes('.')));
  const exact = ok.find((x) => x.symbol === word.toUpperCase());
  return (exact || ok[0])?.symbol;
}

export async function quote(word) {
  const symbol = await resolve(word);
  if (!symbol) throw new Error('not found');
  const { chart } = await get(`https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(symbol)}?range=1d&interval=5m`);
  const m = chart.result[0].meta;
  return {
    symbol,
    name: m.shortName || symbol,
    price: m.regularMarketPrice,
    prev: m.chartPreviousClose,
    currency: symbol.startsWith('^') ? '' : m.currency,
    time: m.regularMarketTime * 1000,
    high: m.regularMarketDayHigh,
    low: m.regularMarketDayLow,
    high52: m.fiftyTwoWeekHigh,
    low52: m.fiftyTwoWeekLow,
    volume: m.regularMarketVolume,
  };
}

export default async function handler(req, res) {
  const words = String(req.query.s || '').split(',').filter(Boolean).slice(0, 20);
  const done = await Promise.allSettled(words.map(quote));
  const items = done.filter((d) => d.status === 'fulfilled').map((d) => d.value);
  res.setHeader('Cache-Control', 's-maxage=30');
  res.status(items.length ? 200 : 502).json({ items });
}
