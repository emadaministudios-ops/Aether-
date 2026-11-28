import { useState } from 'react';
import { Play, RefreshCw, TrendingUp, TrendingDown, Minus } from 'lucide-react';
import { StrategyEvaluation, StrategyRunRecord } from '../types/aether';

interface MarketStrategyViewProps {
  evaluations: StrategyEvaluation[];
  history: StrategyRunRecord[];
  loading: boolean;
  error: string | null;
  onRunStrategy: (symbols: string[], timeframe: string, lotSize: number) => Promise<void>;
}

export function MarketStrategyView({
  evaluations,
  history,
  loading,
  error,
  onRunStrategy,
}: MarketStrategyViewProps) {
  const [symbolsInput, setSymbolsInput] = useState('BTCUSDm, PLTRm, NVDAm');
  const [timeframe, setTimeframe] = useState('M5');
  const [lotSize, setLotSize] = useState('0.01');
  const [selectedOrderJson, setSelectedOrderJson] = useState<string | null>(null);

  const handleRun = async () => {
    const parsedSymbols = symbolsInput
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    const parsedLot = Math.max(0.01, Number(lotSize) || 0.01);
    await onRunStrategy(
      parsedSymbols.length ? parsedSymbols : ['BTCUSDm', 'PLTRm', 'NVDAm'],
      timeframe,
      parsedLot
    );
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4 rounded-xl border border-slate-800 bg-[#111a24] p-6">
        <div>
          <h1 className="text-lg font-semibold text-slate-100">
            Exness MT5 Multi-Indicator Strategy Engine
          </h1>
          <p className="mt-1 text-xs text-slate-400">
            Repaired candlestick signal engine combining EMA(9/21), RSI(14), MACD(12,26,9), and ATR(14) stop-loss / take-profit calibration.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <label className="flex flex-col gap-1 text-xs text-slate-400">
            Symbols
            <input
              type="text"
              value={symbolsInput}
              onChange={(e) => setSymbolsInput(e.target.value)}
              className="w-56 rounded-lg border border-slate-700 bg-[#0b1118] px-3 py-2 font-mono text-xs text-slate-100 focus:border-sky-500 focus:outline-none"
            />
          </label>
          <label className="flex flex-col gap-1 text-xs text-slate-400">
            Timeframe
            <select
              value={timeframe}
              onChange={(e) => setTimeframe(e.target.value)}
              className="rounded-lg border border-slate-700 bg-[#0b1118] px-3 py-2 font-mono text-xs text-slate-100 focus:border-sky-500 focus:outline-none"
            >
              <option value="M5">M5</option>
              <option value="M15">M15</option>
              <option value="H1">H1</option>
              <option value="D1">D1</option>
            </select>
          </label>
          <label className="flex flex-col gap-1 text-xs text-slate-400">
            Lot
            <input
              type="number"
              step="0.01"
              min="0.01"
              value={lotSize}
              onChange={(e) => setLotSize(e.target.value)}
              className="w-20 rounded-lg border border-slate-700 bg-[#0b1118] px-3 py-2 font-mono text-xs text-slate-100 tabular-nums focus:border-sky-500 focus:outline-none"
            />
          </label>
          <button
            type="button"
            onClick={handleRun}
            disabled={loading}
            className="mt-4 inline-flex items-center gap-2 rounded-lg bg-sky-600 px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-sky-500 disabled:opacity-50 whitespace-nowrap shrink-0"
          >
            {loading ? <RefreshCw className="h-4 w-4 animate-spin" /> : <Play className="h-4 w-4" />}
            Run Strategy Check
          </button>
        </div>
      </div>

      {error && (
        <div className="rounded-xl border border-red-500/40 bg-red-500/10 p-4 text-xs text-red-300">
          {error}
        </div>
      )}

      {/* Live Watchlist Grid */}
      <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
        {evaluations.length === 0 && !loading ? (
          <div className="col-span-full rounded-xl border border-slate-800 bg-[#111a24] p-8 text-center">
            <p className="text-sm text-slate-300">No live strategy evaluation loaded yet.</p>
            <button
              type="button"
              onClick={handleRun}
              className="mt-4 rounded-lg bg-sky-600 px-4 py-2 text-xs font-medium text-white hover:bg-sky-500"
            >
              Evaluate Watchlist Now
            </button>
          </div>
        ) : (
          evaluations.map((ev) => {
            const signalColor =
              ev.signal === 'BUY'
                ? 'text-emerald-400'
                : ev.signal === 'SELL'
                  ? 'text-red-400'
                  : 'text-amber-300';
            const SignalIcon =
              ev.signal === 'BUY' ? TrendingUp : ev.signal === 'SELL' ? TrendingDown : Minus;

            return (
              <div
                key={ev.symbol}
                className="flex flex-col justify-between rounded-xl border border-slate-800 bg-[#111a24] p-5"
              >
                <div>
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <h2 className="font-mono text-base font-semibold text-slate-100">
                        {ev.symbol}
                      </h2>
                      <p className="mt-0.5 text-xs text-slate-400">
                        {ev.timeframe} · {ev.source}
                      </p>
                    </div>
                    <div className={`inline-flex items-center gap-1.5 font-mono text-sm font-semibold ${signalColor}`}>
                      <SignalIcon className="h-4 w-4" />
                      {ev.signal}
                    </div>
                  </div>

                  <div className="mt-4 font-mono text-2xl font-semibold text-slate-100 tabular-nums">
                    ${ev.price.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                  </div>

                  <div className="mt-4 grid grid-cols-2 gap-x-4 gap-y-2 border-t border-slate-800 pt-3 font-mono text-xs tabular-nums">
                    <div className="flex justify-between">
                      <span className="text-slate-400">SL</span>
                      <span className="text-red-300">{ev.sl !== null ? `$${ev.sl}` : '—'}</span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-slate-400">TP</span>
                      <span className="text-emerald-300">{ev.tp !== null ? `$${ev.tp}` : '—'}</span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-slate-400">EMA 9/21</span>
                      <span className="text-slate-200">
                        {ev.indicators.emaFast9} / {ev.indicators.emaSlow21}
                      </span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-slate-400">RSI 14</span>
                      <span className="text-slate-200">{ev.indicators.rsi14}</span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-slate-400">MACD Hist</span>
                      <span className="text-slate-200">{ev.indicators.macdHistogram}</span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-slate-400">ATR 14</span>
                      <span className="text-slate-200">{ev.indicators.atr14}</span>
                    </div>
                  </div>

                  <ul className="mt-4 space-y-1 border-t border-slate-800 pt-3 text-xs leading-relaxed text-slate-400">
                    {ev.rationale.map((line, i) => (
                      <li key={i}>• {line}</li>
                    ))}
                  </ul>
                </div>

                {ev.mt5OrderPayload && (
                  <button
                    type="button"
                    onClick={() =>
                      setSelectedOrderJson(JSON.stringify(ev.mt5OrderPayload, null, 2))
                    }
                    className="mt-4 w-full rounded-lg border border-slate-700 py-2 text-xs font-medium text-slate-200 transition-colors hover:bg-slate-800"
                  >
                    Inspect MT5 Order Payload
                  </button>
                )}
              </div>
            );
          })
        )}
      </div>

      {selectedOrderJson && (
        <div className="rounded-xl border border-slate-800 bg-[#111a24] p-5">
          <div className="flex items-center justify-between">
            <h3 className="text-xs font-semibold text-slate-200">MT5 TRADE_ACTION_DEAL Payload</h3>
            <button
              type="button"
              onClick={() => setSelectedOrderJson(null)}
              className="text-xs text-slate-400 hover:text-slate-200"
            >
              Close
            </button>
          </div>
          <pre className="mt-3 overflow-x-auto rounded-lg border border-slate-800 bg-[#0b1118] p-4 font-mono text-xs text-emerald-300">
            {selectedOrderJson}
          </pre>
        </div>
      )}

      {/* Strategy Run Ledger */}
      <div className="rounded-xl border border-slate-800 bg-[#111a24]">
        <div className="border-b border-slate-800 px-6 py-4">
          <h2 className="text-sm font-semibold text-slate-100">Persisted Strategy Evaluation Ledger</h2>
        </div>
        {history.length === 0 ? (
          <p className="px-6 py-6 text-xs text-slate-400">
            Run a strategy check above to record evaluations in SQLite.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-slate-800 text-slate-400">
                <tr>
                  <th className="px-6 py-3 font-medium">Timestamp</th>
                  <th className="px-4 py-3 font-medium">Symbol</th>
                  <th className="px-4 py-3 font-medium">TF</th>
                  <th className="px-4 py-3 font-medium">Signal</th>
                  <th className="px-4 py-3 font-medium text-right">Price</th>
                  <th className="px-4 py-3 font-medium text-right">Stop Loss</th>
                  <th className="px-4 py-3 font-medium text-right">Take Profit</th>
                  <th className="px-6 py-3 font-medium text-right">Confidence</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/70 font-mono tabular-nums">
                {history.map((run) => (
                  <tr key={run.id} className="hover:bg-slate-800/30">
                    <td className="px-6 py-2.5 text-slate-400">
                      {new Date(run.created_at).toLocaleString()}
                    </td>
                    <td className="px-4 py-2.5 font-medium text-slate-200">{run.symbol}</td>
                    <td className="px-4 py-2.5 text-slate-400">{run.timeframe}</td>
                    <td
                      className={`px-4 py-2.5 font-semibold ${
                        run.signal === 'BUY'
                          ? 'text-emerald-400'
                          : run.signal === 'SELL'
                            ? 'text-red-400'
                            : 'text-amber-300'
                      }`}
                    >
                      {run.signal}
                    </td>
                    <td className="px-4 py-2.5 text-right text-slate-200">
                      ${run.price.toFixed(2)}
                    </td>
                    <td className="px-4 py-2.5 text-right text-red-300">
                      {run.sl !== null ? `$${run.sl.toFixed(2)}` : '—'}
                    </td>
                    <td className="px-4 py-2.5 text-right text-emerald-300">
                      {run.tp !== null ? `$${run.tp.toFixed(2)}` : '—'}
                    </td>
                    <td className="px-6 py-2.5 text-right text-slate-300">{run.confidence}%</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
