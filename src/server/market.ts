import { AetherMemory } from './memory.js';

export interface OhlcBar {
  timestamp: string;
  open: number;
  high: number;
  low: number;
  close: number;
  volume?: number;
}

export interface MarketQuote {
  symbol: string;
  displaySymbol: string;
  assetClass: 'crypto' | 'equity';
  price: number;
  change24hPct: number | null;
  high24h: number | null;
  low24h: number | null;
  source: string;
  updatedAt: string;
  candles: OhlcBar[];
}

export interface StrategyIndicators {
  lastClose: number;
  lastOpen: number;
  candleBias: 'bullish' | 'bearish' | 'doji';
  emaFast9: number;
  emaSlow21: number;
  rsi14: number;
  macd: number;
  macdSignal: number;
  macdHistogram: number;
  atr14: number;
}

export interface StrategyEvaluation {
  symbol: string;
  timeframe: string;
  signal: 'BUY' | 'SELL' | 'HOLD';
  confidence: number;
  price: number;
  sl: number | null;
  tp: number | null;
  riskRewardRatio: number;
  lotSize: number;
  magicNumber: number;
  rationale: string[];
  indicators: StrategyIndicators;
  mt5OrderPayload: Record<string, unknown> | null;
  source: string;
  updatedAt: string;
}

interface SymbolSpec {
  canonical: string;
  display: string;
  assetClass: 'crypto' | 'equity';
  coingeckoId?: string;
  coinbasePair?: string;
  yahooTicker: string;
  priceDecimals: number;
  slAtrMultiplier: number;
  tpAtrMultiplier: number;
}

const DEFAULT_SPECS: Record<string, SymbolSpec> = {
  BTCUSDM: {
    canonical: 'BTCUSDm',
    display: 'BTC / USD',
    assetClass: 'crypto',
    coingeckoId: 'bitcoin',
    coinbasePair: 'BTC-USD',
    yahooTicker: 'BTC-USD',
    priceDecimals: 2,
    slAtrMultiplier: 1.5,
    tpAtrMultiplier: 2.5,
  },
  BTC: {
    canonical: 'BTCUSDm',
    display: 'BTC / USD',
    assetClass: 'crypto',
    coingeckoId: 'bitcoin',
    coinbasePair: 'BTC-USD',
    yahooTicker: 'BTC-USD',
    priceDecimals: 2,
    slAtrMultiplier: 1.5,
    tpAtrMultiplier: 2.5,
  },
  ETHUSDM: {
    canonical: 'ETHUSDm',
    display: 'ETH / USD',
    assetClass: 'crypto',
    coingeckoId: 'ethereum',
    coinbasePair: 'ETH-USD',
    yahooTicker: 'ETH-USD',
    priceDecimals: 2,
    slAtrMultiplier: 1.5,
    tpAtrMultiplier: 2.5,
  },
  ETH: {
    canonical: 'ETHUSDm',
    display: 'ETH / USD',
    assetClass: 'crypto',
    coingeckoId: 'ethereum',
    coinbasePair: 'ETH-USD',
    yahooTicker: 'ETH-USD',
    priceDecimals: 2,
    slAtrMultiplier: 1.5,
    tpAtrMultiplier: 2.5,
  },
  PLTRM: {
    canonical: 'PLTRm',
    display: 'PLTR',
    assetClass: 'equity',
    yahooTicker: 'PLTR',
    priceDecimals: 2,
    slAtrMultiplier: 1.5,
    tpAtrMultiplier: 2.5,
  },
  PLTR: {
    canonical: 'PLTRm',
    display: 'PLTR',
    assetClass: 'equity',
    yahooTicker: 'PLTR',
    priceDecimals: 2,
    slAtrMultiplier: 1.5,
    tpAtrMultiplier: 2.5,
  },
  NVDAM: {
    canonical: 'NVDAm',
    display: 'NVDA',
    assetClass: 'equity',
    yahooTicker: 'NVDA',
    priceDecimals: 2,
    slAtrMultiplier: 1.5,
    tpAtrMultiplier: 2.5,
  },
  NVDA: {
    canonical: 'NVDAm',
    display: 'NVDA',
    assetClass: 'equity',
    yahooTicker: 'NVDA',
    priceDecimals: 2,
    slAtrMultiplier: 1.5,
    tpAtrMultiplier: 2.5,
  },
};

export const DEFAULT_WATCHLIST = ['BTCUSDm', 'PLTRm', 'NVDAm'] as const;

const quoteCache = new Map<string, { quote: MarketQuote; expiresAt: number }>();

function resolveSymbolSpec(rawSymbol: string): SymbolSpec {
  const cleaned = rawSymbol.trim().toUpperCase().replace(/[^A-Z0-9-]/g, '');
  if (DEFAULT_SPECS[cleaned]) {
    return DEFAULT_SPECS[cleaned];
  }
  const stripped = cleaned.endsWith('M') && cleaned.length > 2 ? cleaned.slice(0, -1) : cleaned;
  if (DEFAULT_SPECS[stripped]) {
    return DEFAULT_SPECS[stripped];
  }
  return {
    canonical: rawSymbol.trim() || 'BTCUSDm',
    display: stripped,
    assetClass: 'equity',
    yahooTicker: stripped,
    priceDecimals: 2,
    slAtrMultiplier: 1.5,
    tpAtrMultiplier: 2.5,
  };
}

async function fetchJsonWithTimeout(url: string, timeoutMs = 4500): Promise<any> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      signal: controller.signal,
      headers: {
        'User-Agent': 'AetherExecutiveSystem/1.0',
        Accept: 'application/json',
      },
    });
    if (!res.ok) {
      throw new Error(`HTTP ${res.status} from ${new URL(url).hostname}`);
    }
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
}

async function fetchYahooChart(ticker: string, interval = '5m', range = '1d'): Promise<MarketQuote> {
  const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(ticker)}?interval=${encodeURIComponent(interval)}&range=${encodeURIComponent(range)}`;
  const data = await fetchJsonWithTimeout(url, 5000);
  const result = data?.chart?.result?.[0];
  if (!result) {
    throw new Error(`No Yahoo Finance chart data returned for ${ticker}`);
  }
  const meta = result.meta ?? {};
  const timestamps: number[] = result.timestamp ?? [];
  const quoteObj = result.indicators?.quote?.[0] ?? {};
  const opens: Array<number | null> = quoteObj.open ?? [];
  const highs: Array<number | null> = quoteObj.high ?? [];
  const lows: Array<number | null> = quoteObj.low ?? [];
  const closes: Array<number | null> = quoteObj.close ?? [];
  const volumes: Array<number | null> = quoteObj.volume ?? [];

  const candles: OhlcBar[] = [];
  for (let i = 0; i < timestamps.length; i++) {
    const o = opens[i];
    const h = highs[i];
    const l = lows[i];
    const c = closes[i];
    if (
      typeof o === 'number' &&
      typeof h === 'number' &&
      typeof l === 'number' &&
      typeof c === 'number'
    ) {
      candles.push({
        timestamp: new Date(timestamps[i] * 1000).toISOString(),
        open: o,
        high: h,
        low: l,
        close: c,
        volume: typeof volumes[i] === 'number' ? volumes[i]! : undefined,
      });
    }
  }

  const price =
    typeof meta.regularMarketPrice === 'number'
      ? meta.regularMarketPrice
      : candles.at(-1)?.close;
  if (typeof price !== 'number') {
    throw new Error(`No valid price found for ${ticker}`);
  }

  const prevClose = typeof meta.chartPreviousClose === 'number' ? meta.chartPreviousClose : null;
  const change24hPct =
    prevClose && prevClose > 0 ? Number((((price - prevClose) / prevClose) * 100).toFixed(2)) : null;

  return {
    symbol: ticker,
    displaySymbol: ticker,
    assetClass: ticker.endsWith('-USD') ? 'crypto' : 'equity',
    price,
    change24hPct,
    high24h: typeof meta.regularMarketDayHigh === 'number' ? meta.regularMarketDayHigh : null,
    low24h: typeof meta.regularMarketDayLow === 'number' ? meta.regularMarketDayLow : null,
    source: 'Yahoo Finance',
    updatedAt: new Date().toISOString(),
    candles,
  };
}

async function fetchCryptoQuote(spec: SymbolSpec, interval: string): Promise<MarketQuote> {
  // Primary: Yahoo Finance gives both live price and intraday 5m/15m/1h OHLC candles cleanly
  try {
    const yahoo = await fetchYahooChart(spec.yahooTicker, interval, '2d');
    yahoo.symbol = spec.canonical;
    yahoo.displaySymbol = spec.display;
    return yahoo;
  } catch {
    // Fallback to CoinGecko spot + OHLC
  }

  if (!spec.coingeckoId) {
    throw new Error(`No crypto feed configured for ${spec.canonical}`);
  }

  const [spotData, ohlcData] = await Promise.all([
    fetchJsonWithTimeout(
      `https://api.coingecko.com/api/v3/simple/price?ids=${encodeURIComponent(spec.coingeckoId)}&vs_currencies=usd&include_24hr_change=true&include_last_updated_at=true`,
      4500
    ),
    fetchJsonWithTimeout(
      `https://api.coingecko.com/api/v3/coins/${encodeURIComponent(spec.coingeckoId)}/ohlc?vs_currency=usd&days=1`,
      4500
    ).catch(() => []),
  ]);

  const entry = spotData?.[spec.coingeckoId];
  if (!entry || typeof entry.usd !== 'number') {
    throw new Error(`CoinGecko did not return a spot price for ${spec.coingeckoId}`);
  }

  const candles: OhlcBar[] = Array.isArray(ohlcData)
    ? ohlcData
        .filter((row: unknown) => Array.isArray(row) && row.length >= 5)
        .map((row: number[]) => ({
          timestamp: new Date(row[0]).toISOString(),
          open: row[1],
          high: row[2],
          low: row[3],
          close: row[4],
        }))
    : [];

  return {
    symbol: spec.canonical,
    displaySymbol: spec.display,
    assetClass: 'crypto',
    price: entry.usd,
    change24hPct:
      typeof entry.usd_24h_change === 'number' ? Number(entry.usd_24h_change.toFixed(2)) : null,
    high24h: candles.length ? Math.max(...candles.map((c) => c.high)) : null,
    low24h: candles.length ? Math.min(...candles.map((c) => c.low)) : null,
    source: 'CoinGecko',
    updatedAt: entry.last_updated_at
      ? new Date(entry.last_updated_at * 1000).toISOString()
      : new Date().toISOString(),
    candles,
  };
}

export async function getLiveMarketQuote(rawSymbol: string, timeframe = 'M5'): Promise<MarketQuote> {
  const spec = resolveSymbolSpec(rawSymbol);
  const intervalMap: Record<string, string> = {
    M5: '5m',
    M15: '15m',
    H1: '1h',
    D1: '1d',
  };
  const yahooInterval = intervalMap[timeframe.toUpperCase()] ?? '5m';
  const cacheKey = `${spec.canonical}:${yahooInterval}`;
  const cached = quoteCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.quote;
  }

  let quote: MarketQuote;
  if (spec.assetClass === 'crypto') {
    quote = await fetchCryptoQuote(spec, yahooInterval);
  } else {
    const range = yahooInterval === '1d' ? '3mo' : yahooInterval === '1h' ? '1mo' : '5d';
    quote = await fetchYahooChart(spec.yahooTicker, yahooInterval, range);
    quote.symbol = spec.canonical;
    quote.displaySymbol = spec.display;
  }

  quoteCache.set(cacheKey, { quote, expiresAt: Date.now() + 20_000 });
  return quote;
}

function computeEmaSeries(values: number[], period: number): number[] {
  if (values.length === 0) return [];
  const k = 2 / (period + 1);
  const ema: number[] = [values[0]];
  for (let i = 1; i < values.length; i++) {
    ema.push(values[i] * k + ema[i - 1] * (1 - k));
  }
  return ema;
}

function computeRsi(closes: number[], period = 14): number {
  if (closes.length < 2) return 50;
  const lookback = Math.min(period, closes.length - 1);
  let gains = 0;
  let losses = 0;
  for (let i = closes.length - lookback; i < closes.length; i++) {
    const diff = closes[i] - closes[i - 1];
    if (diff >= 0) gains += diff;
    else losses += Math.abs(diff);
  }
  const avgGain = gains / lookback;
  const avgLoss = losses / lookback;
  if (avgLoss === 0) return avgGain === 0 ? 50 : 100;
  const rs = avgGain / avgLoss;
  return Number((100 - 100 / (1 + rs)).toFixed(2));
}

function computeAtr(candles: OhlcBar[], period = 14): number {
  if (candles.length === 0) return 0;
  if (candles.length === 1) return Math.max(candles[0].high - candles[0].low, candles[0].close * 0.005);
  const trs: number[] = [];
  for (let i = 1; i < candles.length; i++) {
    const cur = candles[i];
    const prevClose = candles[i - 1].close;
    const tr = Math.max(
      cur.high - cur.low,
      Math.abs(cur.high - prevClose),
      Math.abs(cur.low - prevClose)
    );
    trs.push(tr);
  }
  const slice = trs.slice(-Math.min(period, trs.length));
  const avg = slice.reduce((acc, v) => acc + v, 0) / slice.length;
  return Math.max(avg, candles.at(-1)!.close * 0.002);
}

export function evaluateCandlestickStrategy(
  quote: MarketQuote,
  timeframe = 'M5',
  lotSize = 0.01,
  magicNumber = 234000
): StrategyEvaluation {
  const spec = resolveSymbolSpec(quote.symbol);
  const candles = quote.candles;

  if (candles.length < 3) {
    const fallbackAtr = quote.price * 0.006;
    return {
      symbol: spec.canonical,
      timeframe,
      signal: 'HOLD',
      confidence: 35,
      price: quote.price,
      sl: null,
      tp: null,
      riskRewardRatio: 1.67,
      lotSize,
      magicNumber,
      rationale: ['Insufficient intraday candle history for multi-indicator confirmation; holding position.'],
      indicators: {
        lastClose: quote.price,
        lastOpen: quote.price,
        candleBias: 'doji',
        emaFast9: quote.price,
        emaSlow21: quote.price,
        rsi14: 50,
        macd: 0,
        macdSignal: 0,
        macdHistogram: 0,
        atr14: Number(fallbackAtr.toFixed(spec.priceDecimals)),
      },
      mt5OrderPayload: null,
      source: quote.source,
      updatedAt: quote.updatedAt,
    };
  }

  const closes = candles.map((c) => c.close);
  const ema9Series = computeEmaSeries(closes, 9);
  const ema21Series = computeEmaSeries(closes, 21);
  const ema12Series = computeEmaSeries(closes, 12);
  const ema26Series = computeEmaSeries(closes, 26);
  const macdLine = ema12Series.map((v, idx) => v - ema26Series[idx]);
  const macdSignalSeries = computeEmaSeries(macdLine, 9);

  const lastBar = candles[candles.length - 1];
  const emaFast9 = ema9Series[ema9Series.length - 1];
  const emaSlow21 = ema21Series[ema21Series.length - 1];
  const rsi14 = computeRsi(closes, 14);
  const macd = macdLine[macdLine.length - 1];
  const macdSignal = macdSignalSeries[macdSignalSeries.length - 1];
  const macdHistogram = macd - macdSignal;
  const atr14 = computeAtr(candles, 14);

  const candleBias: 'bullish' | 'bearish' | 'doji' =
    lastBar.close > lastBar.open
      ? 'bullish'
      : lastBar.close < lastBar.open
        ? 'bearish'
        : 'doji';

  // Composite multi-factor scoring replacing naive single-candle rule in strategy.py
  let score = 0;
  const rationale: string[] = [];

  if (candleBias === 'bullish') {
    score += 1;
    rationale.push(`Latest ${timeframe} candle closed bullish (${lastBar.open.toFixed(2)} -> ${lastBar.close.toFixed(2)}).`);
  } else if (candleBias === 'bearish') {
    score -= 1;
    rationale.push(`Latest ${timeframe} candle closed bearish (${lastBar.open.toFixed(2)} -> ${lastBar.close.toFixed(2)}).`);
  } else {
    rationale.push(`Latest ${timeframe} candle is neutral (doji).`);
  }

  if (emaFast9 > emaSlow21) {
    score += 1;
    rationale.push(`Trend bullish: EMA(9) ${emaFast9.toFixed(2)} > EMA(21) ${emaSlow21.toFixed(2)}.`);
  } else if (emaFast9 < emaSlow21) {
    score -= 1;
    rationale.push(`Trend bearish: EMA(9) ${emaFast9.toFixed(2)} < EMA(21) ${emaSlow21.toFixed(2)}.`);
  }

  if (macdHistogram > 0) {
    score += 1;
    rationale.push(`MACD histogram positive (${macdHistogram.toFixed(3)}).`);
  } else if (macdHistogram < 0) {
    score -= 1;
    rationale.push(`MACD histogram negative (${macdHistogram.toFixed(3)}).`);
  }

  if (rsi14 >= 52 && rsi14 <= 72) {
    score += 1;
    rationale.push(`RSI(14) at ${rsi14} shows constructive upside momentum.`);
  } else if (rsi14 <= 48 && rsi14 >= 28) {
    score -= 1;
    rationale.push(`RSI(14) at ${rsi14} shows downside momentum.`);
  } else if (rsi14 > 72) {
    score -= 1;
    rationale.push(`RSI(14) at ${rsi14} is overbought; caution against chasing longs.`);
  } else if (rsi14 < 28) {
    score += 1;
    rationale.push(`RSI(14) at ${rsi14} is oversold; mean-reversion bounce risk.`);
  }

  let signal: 'BUY' | 'SELL' | 'HOLD' = 'HOLD';
  if (score >= 2) signal = 'BUY';
  else if (score <= -2) signal = 'SELL';

  const slDistance = atr14 * spec.slAtrMultiplier;
  const tpDistance = atr14 * spec.tpAtrMultiplier;

  let sl: number | null = null;
  let tp: number | null = null;
  if (signal === 'BUY') {
    sl = Number((quote.price - slDistance).toFixed(spec.priceDecimals));
    tp = Number((quote.price + tpDistance).toFixed(spec.priceDecimals));
  } else if (signal === 'SELL') {
    sl = Number((quote.price + slDistance).toFixed(spec.priceDecimals));
    tp = Number((quote.price - tpDistance).toFixed(spec.priceDecimals));
  }

  const confidence = Math.min(88, Math.max(42, 50 + Math.abs(score) * 9));

  const mt5OrderPayload =
    signal === 'HOLD'
      ? null
      : {
          action: 'TRADE_ACTION_DEAL',
          symbol: spec.canonical,
          volume: lotSize,
          type: signal === 'BUY' ? 'ORDER_TYPE_BUY' : 'ORDER_TYPE_SELL',
          price: Number(quote.price.toFixed(spec.priceDecimals)),
          sl,
          tp,
          deviation: 10,
          magic: magicNumber,
          comment: `AetherAutoBot-${signal}`,
          type_time: 'ORDER_TIME_GTC',
          type_filling: 'ORDER_FILLING_IOC',
        };

  return {
    symbol: spec.canonical,
    timeframe,
    signal,
    confidence,
    price: Number(quote.price.toFixed(spec.priceDecimals)),
    sl,
    tp,
    riskRewardRatio: Number((spec.tpAtrMultiplier / spec.slAtrMultiplier).toFixed(2)),
    lotSize,
    magicNumber,
    rationale,
    indicators: {
      lastClose: Number(lastBar.close.toFixed(spec.priceDecimals)),
      lastOpen: Number(lastBar.open.toFixed(spec.priceDecimals)),
      candleBias,
      emaFast9: Number(emaFast9.toFixed(spec.priceDecimals)),
      emaSlow21: Number(emaSlow21.toFixed(spec.priceDecimals)),
      rsi14,
      macd: Number(macd.toFixed(4)),
      macdSignal: Number(macdSignal.toFixed(4)),
      macdHistogram: Number(macdHistogram.toFixed(4)),
      atr14: Number(atr14.toFixed(spec.priceDecimals)),
    },
    mt5OrderPayload,
    source: quote.source,
    updatedAt: quote.updatedAt,
  };
}

export async function runStrategyCycle(
  memory: AetherMemory,
  symbols: string[] = [...DEFAULT_WATCHLIST],
  timeframe = 'M5',
  lotSize = 0.01,
  recordPaperRuns = true
): Promise<{
  evaluations: StrategyEvaluation[];
  errors: Array<{ symbol: string; error: string }>;
}> {
  const evaluations: StrategyEvaluation[] = [];
  const errors: Array<{ symbol: string; error: string }> = [];

  await Promise.all(
    symbols.map(async (sym) => {
      try {
        const quote = await getLiveMarketQuote(sym, timeframe);
        const evaluation = evaluateCandlestickStrategy(quote, timeframe, lotSize);
        evaluations.push(evaluation);
        if (recordPaperRuns) {
          memory.saveStrategyRun({
            symbol: evaluation.symbol,
            timeframe: evaluation.timeframe,
            signal: evaluation.signal,
            price: evaluation.price,
            sl: evaluation.sl,
            tp: evaluation.tp,
            confidence: evaluation.confidence,
            indicators_json: JSON.stringify(evaluation.indicators),
            paper_order_json: evaluation.mt5OrderPayload
              ? JSON.stringify(evaluation.mt5OrderPayload)
              : null,
          });
        }
      } catch (err) {
        errors.push({
          symbol: sym,
          error: err instanceof Error ? err.message : String(err),
        });
      }
    })
  );

  return { evaluations, errors };
}
