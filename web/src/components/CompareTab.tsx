import { useMemo, useState } from 'react';
import type * as echarts from 'echarts';
import type { CompareResponse, StrategyId } from '../types';
import { EDITORIAL_TOOLTIP, fmtNum, fmtPct, toneClass } from '../api';
import { EChartBox } from './EChartBox';

interface CompareTabProps {
  compare: CompareResponse | null;
  loading: boolean;
  onSelectStrategy: (id: StrategyId) => void;
}

const COLORS: Record<string, string> = {
  pod_blend: '#0F6B4A',
  momentum_12_1: '#1B365D',
  reversal_st: '#B45309',
  low_vol_idio: '#2B6CB0',
  quality_pit: '#881337',
  spy: '#827C73',
};

const SHORT_NAMES: Record<string, string> = {
  momentum_12_1: '12–1M Mom',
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
          width: sid === 'pod_blend' ? 2.6 : 1.5,
          color: COLORS[sid] || '#57534E',
        },
        itemStyle: { color: COLORS[sid] || '#57534E' },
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
        ...EDITORIAL_TOOLTIP,
        trigger: 'axis',
        valueFormatter: (val: unknown) => (typeof val === 'number' ? `${val.toFixed(3)}x` : String(val)),
      },
      legend: {
        top: 0,
        left: 0,
        itemWidth: 14,
        itemGap: 14,
        textStyle: { color: '#57534E', fontSize: 11, fontFamily: 'IBM Plex Sans' },
      },
      grid: { left: 50, right: showSpy ? 50 : 16, top: 34, bottom: 24 },
      xAxis: {
        type: 'category',
        data: dates,
        axisLine: { lineStyle: { color: '#C9C4B8' } },
        axisLabel: { color: '#78716C', fontSize: 10, fontFamily: 'IBM Plex Mono' },
      },
      yAxis: showSpy
        ? [
            {
              type: 'value',
              scale: true,
              splitLine: { lineStyle: { color: '#ECE9E2', type: 'dashed' } },
              axisLabel: {
                color: '#78716C',
                fontSize: 10,
                fontFamily: 'IBM Plex Mono',
                formatter: (v: number) => `${v.toFixed(2)}x`,
              },
            },
            {
              type: 'value',
              scale: true,
              splitLine: { show: false },
              axisLabel: {
                color: '#827C73',
                fontSize: 10,
                fontFamily: 'IBM Plex Mono',
                formatter: (v: number) => `${v.toFixed(1)}x`,
              },
            },
          ]
        : {
            type: 'value',
            scale: true,
            splitLine: { lineStyle: { color: '#ECE9E2', type: 'dashed' } },
            axisLabel: {
              color: '#78716C',
              fontSize: 10,
              fontFamily: 'IBM Plex Mono',
              formatter: (v: number) => `${v.toFixed(2)}x`,
            },
          },
      series,
    };
  }, [compare, showSpy]);

  if (loading || !compare) {
    return (
      <div className="flex h-64 items-center justify-center border border-[#DFDCD2] bg-[#FFFFFF] font-mono-num text-[12px] text-[#78716C]">
        Evaluating all 4 sleeves and Equal-Risk Pod Blend under current specification…
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-baseline justify-between gap-2 border-b border-[#DFDCD2] pb-2.5">
        <div>
          <h2 className="font-serif-display text-[22px] font-semibold text-[#141413]">
            Multi-Strategy Pod Comparison
          </h2>
          <p className="mt-0.5 text-[12px] text-[#57534E]">
            Four independent sleeves and causal inverse-volatility Pod Blend evaluated under identical neutrality,
            friction, and risk controls. Click any row to inspect that sleeve.
          </p>
        </div>
        <span className="font-mono-num text-[11px] text-[#78716C]">
          Computed in {compare.runtime_ms < 1 ? '<1 ms' : `${compare.runtime_ms.toFixed(0)} ms`}
        </span>
      </div>

      {/* Overlay Equity Curve */}
      <section className="border border-[#DFDCD2] bg-[#FFFFFF] p-4">
        <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-[13px] font-semibold text-[#141413]">
            Net Equity Curves — 4 Independent Sleeves &amp; Equal-Risk Pod Blend{showSpy ? ' (SPY Right Axis)' : ''}
          </h3>
          <button
            type="button"
            onClick={() => setShowSpy((v) => !v)}
            className={`rounded-[2px] border px-2.5 py-0.5 text-[11px] font-medium transition-colors ${
              showSpy
                ? 'border-[#1B365D] bg-[#1B365D] text-white'
                : 'border-[#D5D1C7] bg-[#FAF9F6] text-[#57534E] hover:border-[#141413] hover:text-[#141413]'
            }`}
          >
            {showSpy ? 'SPY: Right Axis' : 'Overlay SPY'}
          </button>
        </div>
        <EChartBox option={overlayOption} height={255} />
      </section>

      {/* Booktabs Comparison Scorecard */}
      <div className="overflow-x-auto border border-[#DFDCD2] bg-[#FFFFFF]">
        <table className="w-full font-mono-num text-[11.5px]">
          <thead>
            <tr className="border-b-[1.5px] border-[#141413] bg-[#FAF9F6] text-[10.5px] uppercase tracking-[0.05em] text-[#57534E]">
              <th className="px-4 py-2 text-left font-sans font-semibold">Strategy Sleeve</th>
              <th className="px-3 py-2 text-right font-semibold">Gross CAGR</th>
              <th className="px-3 py-2 text-right font-semibold">Net CAGR</th>
              <th className="px-3 py-2 text-right font-semibold">Net Sharpe</th>
              <th className="px-3 py-2 text-right font-semibold">Gross Sharpe</th>
              <th className="px-3 py-2 text-right font-semibold">FF6 Alpha (t)</th>
              <th className="px-3 py-2 text-right font-semibold">Max DD</th>
              <th className="px-3 py-2 text-right font-semibold">SPY Beta</th>
              <th className="px-3 py-2 text-right font-semibold">Turnover</th>
              <th className="px-4 py-2 text-right font-semibold">Cost Drag</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[#ECE9E2]">
            {compare.strategies.map((s) => (
              <tr
                key={s.strategy_id}
                onClick={() => onSelectStrategy(s.strategy_id)}
                className={`cursor-pointer transition-colors hover:bg-[#F7F6F2] ${
                  s.strategy_id === 'pod_blend' ? 'border-t border-[#C9C4B8] bg-[#F4F2EC] font-semibold' : ''
                }`}
              >
                <td className="px-4 py-2 font-sans">
                  <div className="flex items-center gap-2">
                    <span
                      className="inline-block h-2 w-2 shrink-0 rounded-[1px]"
                      style={{ backgroundColor: COLORS[s.strategy_id] }}
                    />
                    <span className="whitespace-nowrap text-[#141413]">{s.name}</span>
                  </div>
                </td>
                <td className="px-3 py-2 text-right text-[#B45309]">{fmtPct(s.gross_cagr, 2, true)}</td>
                <td className={`px-3 py-2 text-right ${toneClass(s.net_cagr)}`}>{fmtPct(s.net_cagr, 2, true)}</td>
                <td className={`px-3 py-2 text-right ${toneClass(s.net_sharpe)}`}>{fmtNum(s.net_sharpe, 2)}</td>
                <td className="px-3 py-2 text-right text-[#78716C]">{fmtNum(s.gross_sharpe, 2)}</td>
                <td className={`px-3 py-2 text-right whitespace-nowrap ${toneClass(s.alpha_ann)}`}>
                  {fmtPct(s.alpha_ann, 2, true)} ({fmtNum(s.alpha_tstat, 2)}){s.alpha_sig}
                </td>
                <td className="px-3 py-2 text-right text-[#B42318]">{fmtPct(s.max_drawdown, 2)}</td>
                <td className="px-3 py-2 text-right text-[#1B365D]">{fmtNum(s.realized_beta, 3, true)}</td>
                <td className="px-3 py-2 text-right text-[#57534E]">{fmtNum(s.ann_turnover, 1)}x</td>
                <td className="px-4 py-2 text-right text-[#B42318]">-{fmtPct(s.total_cost_ann, 2)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {/* Pairwise Correlation Matrix + Average Pod Weights */}
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-3">
        <section className="overflow-x-auto border border-[#DFDCD2] bg-[#FFFFFF] p-4 xl:col-span-2">
          <h3 className="mb-2.5 text-[12px] font-semibold uppercase tracking-[0.06em] text-[#57534E]">
            Daily Net Return Correlation Matrix
          </h3>
          <table className="w-full font-mono-num text-[11.5px]">
            <thead>
              <tr className="border-b border-[#DFDCD2] text-[10.5px] text-[#78716C]">
                <th className="py-1.5 text-left font-sans font-semibold">Sleeve</th>
                {compare.ordered_ids.map((c) => (
                  <th key={c} className="px-2 py-1.5 text-center font-medium">
                    {SHORT_NAMES[c]}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {compare.ordered_ids.map((r) => (
                <tr key={r} className="border-b border-[#F2EFE8] last:border-b-0">
                  <td className="py-1.5 font-sans text-[#141413]">{SHORT_NAMES[r]}</td>
                  {compare.ordered_ids.map((c) => {
                    const val = compare.correlation_matrix[r]?.[c] ?? 0;
                    const isDiag = r === c;
                    const cellCls = isDiag
                      ? 'bg-[#F1EFE9] text-[#78716C]'
                      : val > 0.35
                        ? 'bg-[#FCECEB] text-[#7A1811] font-medium'
                        : val < -0.1
                          ? 'bg-[#E6F4EE] text-[#0B4F36] font-medium'
                          : 'bg-[#FAF9F6] text-[#141413]';
                    return (
                      <td key={c} className="p-1 text-center">
                        <div className={`py-1 ${cellCls}`}>{val.toFixed(2)}</div>
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </section>

        <section className="border border-[#DFDCD2] bg-[#FFFFFF] p-4">
          <h3 className="mb-3 text-[12px] font-semibold uppercase tracking-[0.06em] text-[#57534E]">
            Pod Blend Average Capital Split
          </h3>
          <div className="space-y-2.5">
            {Object.entries(compare.pod_avg_weights).map(([sid, pct]) => (
              <div key={sid} className="space-y-1">
                <div className="flex justify-between text-[11.5px]">
                  <span className="text-[#141413]">{SHORT_NAMES[sid] || sid}</span>
                  <span className="font-mono-num font-medium text-[#141413]">{pct.toFixed(1)}%</span>
                </div>
                <div className="h-[5px] w-full bg-[#ECE9E2]">
                  <div
                    className="h-full"
                    style={{ width: `${Math.min(100, pct)}%`, backgroundColor: COLORS[sid] || '#1B365D' }}
                  />
                </div>
              </div>
            ))}
          </div>
          <p className="mt-3.5 border-t border-[#ECE9E2] pt-2.5 text-[11px] leading-relaxed text-[#57534E]">
            <strong className="font-semibold text-[#141413]">Unnetted pod accounting:</strong> Pod Blend aggregates
            standalone sleeve returns and friction without internal cross-sleeve netting (conservative upper bound vs. a
            central risk book; daily inverse-vol allocation shifts do not charge separate sleeve-reallocation turnover).
          </p>
        </section>
      </div>
    </div>
  );
}
