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

const STEP = { '1d': '5m', '5d': '30m', '1mo': '1d', '3mo': '1d', '6mo': '1d', '1y': '1wk', '5y': '1mo' };

export async function quote(word, range = '1d', withCandles = false) {
  const symbol = await resolve(word);
  if (!symbol) throw new Error('not found');
  const { chart } = await get(`https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(symbol)}?range=${range}&interval=${STEP[range]}`);
  const m = chart.result[0].meta;
  const closes = (chart.result[0].indicators.quote[0].close || []).filter((v) => v != null);
  const r0 = chart.result[0], k = r0.indicators.quote[0];
  const candles = withCandles ? (r0.timestamp || []).map((t, i) => ({ t: t * 1000, o: k.open[i], h: k.high[i], l: k.low[i], c: k.close[i], v: k.volume[i] }))
    .filter((d) => [d.o, d.h, d.l, d.c].every((v) => v != null)).slice(-120) : undefined;
  const skip = Math.ceil(closes.length / 80) || 1;
  const spark = closes.filter((_, i) => i % skip === 0 || i === closes.length - 1);
  return {
    symbol,
    name: m.shortName || symbol,
    price: m.regularMarketPrice,
    prev: m.chartPreviousClose,
    currency: symbol.startsWith('^') ? '' : m.currency,
    time: m.regularMarketTime * 1000,
    spark,
    candles,
    high: m.regularMarketDayHigh || (range === '1d' ? Math.max(...k.high.filter((v) => v != null)) : null),
    low: m.regularMarketDayLow || (range === '1d' ? Math.min(...k.low.filter((v) => v != null)) : null),
    high52: m.fiftyTwoWeekHigh,
    low52: m.fiftyTwoWeekLow,
    volume: m.regularMarketVolume || (range === '1d' ? k.volume.reduce((a, v) => a + (v || 0), 0) : null),
  };
}

export default async function handler(req, res) {
  const words = String(req.query.s || '').split(',').filter(Boolean).slice(0, 20);
  const range = STEP[req.query.range] ? req.query.range : '1d';
  const done = await Promise.allSettled(words.map((w) => quote(w, range, req.query.candles === '1')));
  const items = done.filter((d) => d.status === 'fulfilled').map((d) => d.value);
  res.setHeader('Cache-Control', 's-maxage=30');
  res.status(items.length ? 200 : 502).json({ items });
}
