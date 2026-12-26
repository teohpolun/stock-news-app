// 估值评估：Yahoo Finance 基本面数据 + 简单规则打分（非官方接口，仅供参考）
const UA = { 'User-Agent': 'Mozilla/5.0' };
let session = null;

async function getSession() {
  if (session && Date.now() - session.t < 3600e3) return session;
  const r1 = await fetch('https://fc.yahoo.com', { headers: UA, redirect: 'manual' });
  const cookie = (r1.headers.getSetCookie?.() || []).map((c) => c.split(';')[0]).join('; ');
  const r2 = await fetch('https://query1.finance.yahoo.com/v1/test/getcrumb', { headers: { ...UA, cookie } });
  const crumb = await r2.text();
  if (!r2.ok || !crumb || crumb.includes('<')) throw new Error('crumb');
  session = { t: Date.now(), cookie, crumb };
  return session;
}

async function summary(symbol) {
  for (let tries = 0; tries < 2; tries++) {
    const { cookie, crumb } = await getSession();
    const url = `https://query1.finance.yahoo.com/v10/finance/quoteSummary/${encodeURIComponent(symbol)}?modules=price,summaryDetail,defaultKeyStatistics,financialData&crumb=${encodeURIComponent(crumb)}`;
    const r = await fetch(url, { headers: { ...UA, cookie } });
    if (r.status === 401 || r.status === 403) { session = null; continue; }
    if (!r.ok) throw new Error(r.status);
    return (await r.json()).quoteSummary.result[0];
  }
  throw new Error('auth');
}

const raw = (o) => (o && typeof o === 'object' ? o.raw : o) ?? null;
const f = (n, d = 2) => (n == null ? '-' : n.toFixed(d));

export default async function handler(req, res) {
  const s = String(req.query.s || '');
  if (!/^[A-Z0-9.\-]{1,12}$/i.test(s)) return res.status(400).json({ error: '这类代码没有估值数据' });
  try {
    const d = await summary(s);
    const my = /\.KL$/i.test(s);
    const price = raw(d.price?.regularMarketPrice);
    const pe = raw(d.summaryDetail?.trailingPE), fpe = raw(d.summaryDetail?.forwardPE) ?? raw(d.defaultKeyStatistics?.forwardPE);
    const pb = raw(d.defaultKeyStatistics?.priceToBook);
    const eps = raw(d.defaultKeyStatistics?.trailingEps), bvps = raw(d.defaultKeyStatistics?.bookValue);
    const target = raw(d.financialData?.targetMeanPrice), analysts = raw(d.financialData?.numberOfAnalystOpinions);
    const hi = raw(d.summaryDetail?.fiftyTwoWeekHigh), lo = raw(d.summaryDetail?.fiftyTwoWeekLow);
    const dy = raw(d.summaryDetail?.dividendYield), roe = raw(d.financialData?.returnOnEquity);
    const graham = eps > 0 && bvps > 0 ? Math.sqrt(22.5 * eps * bvps) : null;

    const signals = []; // tone: 1 偏低估, 0 合理, -1 偏高估
    const add = (name, value, tone, note, scored = true) => signals.push({ name, value, tone, note, scored });

    if (pe != null && pe > 0) {
      const [cheap, rich] = my ? [11, 18] : [15, 30];
      add('市盈率 PE', f(pe, 1), pe <= cheap ? 1 : pe >= rich ? -1 : 0, `参考：${my ? '马股' : '美股'}低于 ${cheap} 偏便宜，高于 ${rich} 偏贵`);
    } else if (pe == null || pe <= 0) add('市盈率 PE', '亏损或无数据', 0, '没有盈利，PE 不适用', false);
    if (fpe != null && fpe > 0) add('预测市盈率', f(fpe, 1), 0, '分析师预期盈利下的 PE，仅供参考', false);
    if (pb != null && pb > 0) {
      const [cheap, rich] = my ? [1, 2] : [2, 7];
      add('市净率 PB', f(pb, 2), pb <= cheap ? 1 : pb >= rich ? -1 : 0, `低于 ${cheap} 偏便宜，高于 ${rich} 偏贵；银行股通常较低`);
    }
    if (target != null && price) {
      const up = (target / price - 1) * 100;
      add('分析师目标价', f(target), up >= 15 ? 1 : up <= -10 ? -1 : 0, `${analysts ?? '?'} 位分析师平均目标价，较现价${up >= 0 ? '高' : '低'} ${Math.abs(up).toFixed(1)}%`);
    }
    if (graham != null && price) {
      const r = price / graham;
      add('格雷厄姆合理价', f(graham), r <= 0.8 ? 1 : r >= 1.2 ? -1 : 0, `用盈利和净资产估算，现价是它的 ${(r * 100).toFixed(0)}%`);
    }
    if (hi > 0 && lo > 0 && hi > lo && price) {
      const pos = (price - lo) / (hi - lo);
      add('52周位置', `${(pos * 100).toFixed(0)}%`, pos <= 0.25 ? 1 : pos >= 0.85 ? -1 : 0, `0% 是一年最低价，100% 是最高价（${f(lo)} 至 ${f(hi)}）`, false);
    }
    if (dy != null) add('股息率', `${(dy * 100).toFixed(2)}%`, 0, '每年派息占股价的比例', false);
    if (roe != null) add('股东回报率 ROE', `${(roe * 100).toFixed(1)}%`, 0, '越高代表公司赚钱效率越好', false);

    const scored = signals.filter((x) => x.scored);
    const avg = scored.length ? scored.reduce((a, x) => a + x.tone, 0) / scored.length : 0;
    const verdict = scored.length < 2 ? 'unknown' : avg >= 0.4 ? 'under' : avg <= -0.4 ? 'over' : 'fair';
    const fairs = [graham, target].filter((n) => n > 0);
    const value = fairs.length ? fairs.reduce((a, b) => a + b) / fairs.length : null;
    const fair = { value, graham, target, buyBelow: value ? value * 0.85 : null, margin: value && price ? (value / price - 1) * 100 : null };
    res.setHeader('Cache-Control', 's-maxage=3600');
    res.json({ verdict, avg, count: scored.length, signals, fair, price, currency: raw(d.price?.currency) });
  } catch (e) {
    console.error(e);
    res.status(502).json({ error: '暂时拿不到估值数据' });
  }
}
