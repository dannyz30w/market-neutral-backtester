import { useMemo, useState } from 'react';
import type * as echarts from 'echarts';
import { GitCompareArrows } from 'lucide-react';
import type { CompareResponse, StrategyId } from '../types';
import { fmtNum, fmtPct, toneClass } from '../api';
import { EChartBox } from './EChartBox';

interface CompareTabProps {
  compare: CompareResponse | null;
  loading: boolean;
  onSelectStrategy: (id: StrategyId) => void;
}

const COLORS: Record<string, string> = {
  pod_blend: '#10b981',
  momentum_12_1: '#38bdf8',
  reversal_st: '#f59e0b',
  low_vol_idio: '#a78bfa',
  quality_pit: '#fb7185',
  spy: '#64748b',
};

const SHORT_NAMES: Record<string, string> = {
  momentum_12_1: '12-1M Mom',
  reversal_st: 'ST Reversal',
  low_vol_idio: 'Idio Low-Vol',
  quality_pit: 'PIT Quality',
  pod_blend: 'Pod Blend',
};

export function CompareTab({ compare, loading, onSelectStrategy }: CompareTabProps) {
  const [showSpy, setShowSpy] = useState(false);

  const overlayOption = useMemo<echarts.EChartsCoreOption>(() => {
    if (!compare) return {};
    const dates = compare.equity_curves.map((p) => String(p.date));
    const series = [
      ...compare.ordered_ids.map((sid) => ({
        name: SHORT_NAMES[sid] || sid,
        type: 'line',
        yAxisIndex: 0,
        data: compare.equity_curves.map((p) => Number(p[sid] ?? 1)),
        showSymbol: false,
        lineStyle: {
          width: sid === 'pod_blend' ? 2.8 : 1.6,
          color: COLORS[sid] || '#94a3b8',
        },
        itemStyle: { color: COLORS[sid] || '#94a3b8' },
      })),
      ...(showSpy
        ? [
            {
              name: 'SPY (Right)',
              type: 'line',
              yAxisIndex: 1,
              data: compare.equity_curves.map((p) => Number(p.spy ?? 1)),
              showSymbol: false,
              lineStyle: { width: 1.2, type: 'dashed', color: COLORS.spy },
              itemStyle: { color: COLORS.spy },
            },
          ]
        : []),
    ];

    return {
      backgroundColor: 'transparent',
      tooltip: {
        trigger: 'axis',
        backgroundColor: '#0f172a',
        borderColor: '#334155',
        textStyle: { color: '#e2e8f0', fontSize: 11, fontFamily: 'JetBrains Mono' },
      },
      legend: { top: 2, right: 12, textStyle: { color: '#94a3b8', fontSize: 11 } },
      grid: { left: 54, right: showSpy ? 54 : 20, top: 34, bottom: 26 },
      xAxis: {
        type: 'category',
        data: dates,
        axisLine: { lineStyle: { color: '#1e293b' } },
        axisLabel: { color: '#64748b', fontSize: 10, fontFamily: 'JetBrains Mono' },
      },
      yAxis: showSpy
        ? [
            {
              type: 'value',
              scale: true,
              splitLine: { lineStyle: { color: '#162032' } },
              axisLabel: {
                color: '#64748b',
                fontSize: 10,
                fontFamily: 'JetBrains Mono',
                formatter: (v: number) => `${v.toFixed(2)}x`,
              },
            },
            {
              type: 'value',
              scale: true,
              splitLine: { show: false },
              axisLabel: {
                color: '#64748b',
                fontSize: 10,
                fontFamily: 'JetBrains Mono',
                formatter: (v: number) => `${v.toFixed(1)}x`,
              },
            },
          ]
        : {
            type: 'value',
            scale: true,
            splitLine: { lineStyle: { color: '#162032' } },
            axisLabel: {
              color: '#64748b',
              fontSize: 10,
              fontFamily: 'JetBrains Mono',
              formatter: (v: number) => `${v.toFixed(2)}x`,
            },
          },
      series,
    };
  }, [compare, showSpy]);

  if (loading || !compare) {
    return (
      <div className="flex h-64 items-center justify-center rounded-lg border border-slate-800 bg-[#0d131d] font-mono-num text-xs text-slate-400">
        Running all 4 orthogonal sleeves + Equal-Risk Pod Blend under current constraints...
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-800/80 bg-[#0d131d] px-4 py-3">
        <div>
          <div className="flex items-center gap-2">
            <GitCompareArrows className="h-4 w-4 text-emerald-400" />
            <h2 className="text-sm font-semibold text-white">
              Multi-Strategy Pod Comparison & Pairwise Correlation Matrix
            </h2>
          </div>
          <p className="mt-0.5 text-xs text-slate-400">
            All 4 sleeves and the causal inverse-volatility Pod Blend evaluated under identical neutrality, friction, and
            risk controls (computed in {compare.runtime_ms} ms).
          </p>
        </div>
      </div>

      {/* Overlay Equity Curve */}
      <div className="rounded-lg border border-slate-800/90 bg-[#0d131d] p-4">
        <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-200">
            Net Equity Curves — 4 Independent Sleeves vs. Equal-Risk Pod Blend{showSpy ? ' vs. SPY (Right Axis)' : ''}
          </h3>
          <button
            type="button"
            onClick={() => setShowSpy((v) => !v)}
            className={`rounded border px-2 py-0.5 text-[11px] font-medium transition ${
              showSpy
                ? 'border-sky-500/50 bg-sky-500/15 text-sky-300'
                : 'border-slate-800 bg-[#090d14] text-slate-400 hover:text-slate-200'
            }`}
          >
            {showSpy ? 'SPY: On (Right Axis)' : 'Show SPY'}
          </button>
        </div>
        <EChartBox option={overlayOption} height={265} />
      </div>

      {/* Comparison Scorecard Table */}
      <div className="overflow-x-auto rounded-lg border border-slate-800/90 bg-[#0d131d]">
        <table className="w-full font-mono-num text-xs">
          <thead>
            <tr className="border-b border-slate-800 bg-[#0a0f18] text-[11px] uppercase tracking-wider text-slate-400">
              <th className="px-4 py-2 text-left font-sans">Strategy Sleeve</th>
              <th className="px-3 py-2 text-right">Gross CAGR</th>
              <th className="px-3 py-2 text-right">Net CAGR</th>
              <th className="px-3 py-2 text-right">Net Sharpe</th>
              <th className="px-3 py-2 text-right">Gross Sharpe</th>
              <th className="px-3 py-2 text-right">FF6 Alpha (t)</th>
              <th className="px-3 py-2 text-right">Max DD</th>
              <th className="px-3 py-2 text-right">SPY Beta</th>
              <th className="px-3 py-2 text-right">Turnover</th>
              <th className="px-4 py-2 text-right">Cost Drag</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-800/60">
            {compare.strategies.map((s) => (
              <tr
                key={s.strategy_id}
                onClick={() => onSelectStrategy(s.strategy_id)}
                className={`cursor-pointer transition hover:bg-slate-800/40 ${
                  s.strategy_id === 'pod_blend' ? 'bg-emerald-950/20 font-semibold' : ''
                }`}
              >
                <td className="px-4 py-2 font-sans">
                  <div className="flex items-center gap-2">
                    <span
                      className="inline-block h-2.5 w-2.5 shrink-0 rounded-full"
                      style={{ backgroundColor: COLORS[s.strategy_id] }}
                    />
                    <span className="whitespace-nowrap text-slate-100">{s.name}</span>
                  </div>
                </td>
                <td className="px-3 py-2 text-right text-amber-300">{fmtPct(s.gross_cagr, 2, true)}</td>
                <td className={`px-3 py-2 text-right ${toneClass(s.net_cagr)}`}>{fmtPct(s.net_cagr, 2, true)}</td>
                <td className={`px-3 py-2 text-right ${toneClass(s.net_sharpe)}`}>{fmtNum(s.net_sharpe, 2)}</td>
                <td className="px-3 py-2 text-right text-slate-400">{fmtNum(s.gross_sharpe, 2)}</td>
                <td className={`px-3 py-2 text-right whitespace-nowrap ${toneClass(s.alpha_ann)}`}>
                  {fmtPct(s.alpha_ann, 2, true)} ({fmtNum(s.alpha_tstat, 2)}){s.alpha_sig}
                </td>
                <td className="px-3 py-2 text-right text-rose-400">{fmtPct(s.max_drawdown, 2)}</td>
                <td className="px-3 py-2 text-right text-sky-300">{fmtNum(s.realized_beta, 3, true)}</td>
                <td className="px-3 py-2 text-right text-slate-300">{fmtNum(s.ann_turnover, 1)}x</td>
                <td className="px-4 py-2 text-right text-rose-300">-{fmtPct(s.total_cost_ann, 2)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {/* Pairwise Correlation Matrix + Average Pod Weights */}
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-3">
        <div className="xl:col-span-2 overflow-x-auto rounded-lg border border-slate-800/90 bg-[#0d131d] p-4">
          <h3 className="mb-3 text-xs font-semibold uppercase tracking-wider text-slate-200">
            Daily Net Return Correlation Matrix (Uncorrelated Alpha Check)
          </h3>
          <table className="w-full font-mono-num text-xs">
            <thead>
              <tr className="text-[11px] text-slate-400">
                <th className="py-1.5 text-left">Sleeve</th>
                {compare.ordered_ids.map((c) => (
                  <th key={c} className="px-2 py-1.5 text-center">
                    {SHORT_NAMES[c]}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {compare.ordered_ids.map((r) => (
                <tr key={r}>
                  <td className="py-1.5 font-sans text-slate-300">{SHORT_NAMES[r]}</td>
                  {compare.ordered_ids.map((c) => {
                    const val = compare.correlation_matrix[r]?.[c] ?? 0;
                    const isDiag = r === c;
                    const bg = isDiag
                      ? 'bg-slate-800/80 text-slate-300'
                      : val > 0.35
                        ? 'bg-rose-500/25 text-rose-200'
                        : val < -0.15
                          ? 'bg-emerald-500/25 text-emerald-200'
                          : 'bg-sky-500/10 text-slate-200';
                    return (
                      <td key={c} className="p-1 text-center">
                        <div className={`rounded py-1.5 ${bg}`}>{val.toFixed(2)}</div>
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <div className="rounded-lg border border-slate-800/90 bg-[#0d131d] p-4">
          <h3 className="mb-3 text-xs font-semibold uppercase tracking-wider text-slate-200">
            Pod Blend Avg. Capital Allocation
          </h3>
          <div className="space-y-3">
            {Object.entries(compare.pod_avg_weights).map(([sid, pct]) => (
              <div key={sid} className="space-y-1">
                <div className="flex justify-between text-xs">
                  <span className="text-slate-300">{SHORT_NAMES[sid] || sid}</span>
                  <span className="font-mono-num text-slate-100">{pct.toFixed(1)}%</span>
                </div>
                <div className="h-2 w-full overflow-hidden rounded bg-slate-800">
                  <div
                    className="h-full rounded"
                    style={{ width: `${Math.min(100, pct)}%`, backgroundColor: COLORS[sid] || '#10b981' }}
                  />
                </div>
              </div>
            ))}
          </div>
          <p className="mt-4 text-[11px] leading-relaxed text-slate-400">
            Weights dynamically inverse-vol rebalance each day using strictly trailing 63-day realized sleeve volatility
            (<code className="text-slate-300">t-1</code> shifted, zero look-ahead) bounded in [10%, 45%].
          </p>
          <p className="mt-2 rounded border border-slate-800/80 bg-[#090d14] p-2 text-[10px] leading-relaxed text-slate-400">
            <strong className="text-slate-300">Unnetted Pod Accounting:</strong> Pod Blend aggregates standalone sleeve
            returns and costs without internal cross-sleeve netting (conservative upper bound on friction vs. a central
            risk book; daily sleeve weight scaling does not charge separate capital-reallocation turnover).
          </p>
        </div>
      </div>
    </div>
  );
}
