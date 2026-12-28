import { useMemo } from 'react';
import type * as echarts from 'echarts';
import type { BacktestResponse } from '../types';
import { EDITORIAL_TOOLTIP, fmtNum, fmtPct, toneClass } from '../api';
import { EChartBox } from './EChartBox';

interface ValidationTabProps {
  data: BacktestResponse;
  activeWindow: string | null;
}

export function ValidationTab({ data, activeWindow }: ValidationTabProps) {
  const { in_sample, out_of_sample, oos_diagnostics, walk_forward, stress_regimes, is_oos_split_date } = data;

  const wfChartOption = useMemo<echarts.EChartsCoreOption>(
    () => ({
      backgroundColor: 'transparent',
      tooltip: {
        ...EDITORIAL_TOOLTIP,
        trigger: 'axis',
        axisPointer: { type: 'shadow' },
        valueFormatter: (val: unknown) => (typeof val === 'number' ? `${val.toFixed(2)}%` : String(val)),
      },
      legend: { top: 0, left: 0, textStyle: { color: '#57534E', fontSize: 11, fontFamily: 'IBM Plex Sans' } },
      grid: { left: 48, right: 16, top: 32, bottom: 30 },
      xAxis: {
        type: 'category',
        data: walk_forward.map((w) => `${w.year}${w.regime === 'Blind OOS' ? '*' : ''}`),
        axisLine: { lineStyle: { color: '#C9C4B8' } },
        axisLabel: { color: '#57534E', fontSize: 10.5, fontFamily: 'IBM Plex Mono' },
      },
      yAxis: {
        type: 'value',
        splitLine: { lineStyle: { color: '#ECE9E2', type: 'dashed' } },
        axisLabel: {
          color: '#78716C',
          fontSize: 10,
          fontFamily: 'IBM Plex Mono',
          formatter: (v: number) => `${v.toFixed(0)}%`,
        },
      },
      series: [
        {
          name: 'Net Strategy Return',
          type: 'bar',
          itemStyle: { color: '#0F6B4A' },
          data: walk_forward.map((w) => ({
            value: Number((w.net_return * 100).toFixed(2)),
            itemStyle: {
              color:
                w.regime === 'Blind OOS'
                  ? w.net_return >= 0
                    ? '#1B365D'
                    : '#B42318'
                  : w.net_return >= 0
                    ? '#0F6B4A'
                    : '#C2410C',
            },
          })),
        },
        {
          name: 'SPY Benchmark',
          type: 'bar',
          data: walk_forward.map((w) => Number((w.spy_return * 100).toFixed(2))),
          itemStyle: { color: '#D6D3CB' },
        },
      ],
    }),
    [walk_forward],
  );

  const comparisonRows = [
    {
      label: 'Net CAGR (Spread)',
      isVal: fmtPct(in_sample.net.cagr, 2, true),
      oosVal: fmtPct(out_of_sample.net.cagr, 2, true),
      isTone: toneClass(in_sample.net.cagr),
      oosTone: toneClass(out_of_sample.net.cagr),
    },
    {
      label: 'Gross CAGR (Pre-Cost)',
      isVal: fmtPct(in_sample.gross.cagr, 2, true),
      oosVal: fmtPct(out_of_sample.gross.cagr, 2, true),
      isTone: 'text-[#B45309]',
      oosTone: 'text-[#B45309]',
    },
    {
      label: 'Net Sharpe Ratio',
      isVal: fmtNum(in_sample.net.sharpe, 2),
      oosVal: fmtNum(out_of_sample.net.sharpe, 2),
      isTone: toneClass(in_sample.net.sharpe),
      oosTone: toneClass(out_of_sample.net.sharpe),
    },
    {
      label: 'Annualized Volatility',
      isVal: fmtPct(in_sample.net.ann_vol, 2),
      oosVal: fmtPct(out_of_sample.net.ann_vol, 2),
      isTone: 'text-[#141413]',
      oosTone: 'text-[#141413]',
    },
    {
      label: 'Max Drawdown (Net)',
      isVal: fmtPct(in_sample.net.max_drawdown, 2),
      oosVal: fmtPct(out_of_sample.net.max_drawdown, 2),
      isTone: 'text-[#B42318]',
      oosTone: 'text-[#B42318]',
    },
    {
      label: 'FF6 Alpha (Newey-West)',
      isVal: `${fmtPct(in_sample.attribution_net.alpha_ann, 2, true)} ${in_sample.attribution_net.alpha_sig}`.trim(),
      oosVal: `${fmtPct(out_of_sample.attribution_net.alpha_ann, 2, true)} ${out_of_sample.attribution_net.alpha_sig}`.trim(),
      isTone: toneClass(in_sample.attribution_net.alpha_ann),
      oosTone: toneClass(out_of_sample.attribution_net.alpha_ann),
    },
    {
      label: 'Alpha t-Statistic',
      isVal: fmtNum(in_sample.attribution_net.alpha_tstat, 2, true),
      oosVal: fmtNum(out_of_sample.attribution_net.alpha_tstat, 2, true),
      isTone: toneClass(in_sample.attribution_net.alpha_tstat),
      oosTone: toneClass(out_of_sample.attribution_net.alpha_tstat),
    },
    {
      label: 'Realized SPY Beta',
      isVal: fmtNum(in_sample.net.realized_beta_spy, 3, true),
      oosVal: fmtNum(out_of_sample.net.realized_beta_spy, 3, true),
      isTone: 'text-[#1B365D]',
      oosTone: 'text-[#1B365D]',
    },
    {
      label: 'Ann. 1-Way Turnover',
      isVal: `${fmtNum(in_sample.net.ann_turnover, 1)}x`,
      oosVal: `${fmtNum(out_of_sample.net.ann_turnover, 1)}x`,
      isTone: 'text-[#57534E]',
      oosTone: 'text-[#57534E]',
    },
    {
      label: '95% Daily Hist. VaR',
      isVal: fmtPct(in_sample.net.var_95_hist, 2),
      oosVal: fmtPct(out_of_sample.net.var_95_hist, 2),
      isTone: 'text-[#57534E]',
      oosTone: 'text-[#57534E]',
    },
  ];

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-baseline justify-between gap-3 border-b border-[#DFDCD2] pb-3">
        <div>
          <h2 className="font-serif-display text-[22px] font-semibold text-[#141413]">
            Out-of-Sample Split, Stress Regimes &amp; Annual Walk-Forward
          </h2>
          <p className="mt-1 font-mono-num text-[11px] text-[#78716C]">
            In-Sample {in_sample.start_date} to {in_sample.end_date} ({in_sample.trading_days}d) · Blind OOS{' '}
            {out_of_sample.start_date} to {out_of_sample.end_date} ({out_of_sample.trading_days}d) · Cutoff{' '}
            {is_oos_split_date}
            {activeWindow ? ' · Note: validation panels always evaluate the full chronological sample.' : ''}
          </p>
        </div>

        <div className="border border-[#DFDCD2] bg-[#FFFFFF] px-3 py-1.5 font-mono-num text-[11.5px]">
          <span className="text-[#78716C]">OOS / IS Sharpe Retention: </span>
          <strong
            className={
              oos_diagnostics.sharpe_retention_ratio !== null && oos_diagnostics.sharpe_retention_ratio >= 0.5
                ? 'text-[#0F6B4A]'
                : 'text-[#B45309]'
            }
          >
            {oos_diagnostics.sharpe_retention_ratio !== null
              ? `${(oos_diagnostics.sharpe_retention_ratio * 100).toFixed(0)}%`
              : 'N/A'}
          </strong>
        </div>
      </div>

      {/* IS/OOS Scorecard + Stress Windows */}
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
        <section className="overflow-x-auto border border-[#DFDCD2] bg-[#FFFFFF]">
          <div className="border-b border-[#DFDCD2] bg-[#FAF9F6] px-4 py-2.5 text-[12px] font-semibold uppercase tracking-[0.06em] text-[#57534E]">
            In-Sample vs. Blind Out-of-Sample Scorecard
          </div>
          <table className="w-full font-mono-num text-[12px]">
            <thead>
              <tr className="border-b-[1.5px] border-[#141413] text-[10.5px] uppercase tracking-[0.05em] text-[#78716C]">
                <th className="px-4 py-2 text-left font-sans font-semibold">Metric</th>
                <th className="px-4 py-2 text-right font-semibold text-[#0F6B4A]">In-Sample</th>
                <th className="px-4 py-2 text-right font-semibold text-[#1B365D]">Blind OOS</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#ECE9E2]">
              {comparisonRows.map((row) => (
                <tr key={row.label} className="hover:bg-[#FAF9F6]">
                  <td className="px-4 py-2 font-sans text-[#141413]">{row.label}</td>
                  <td className={`px-4 py-2 text-right font-medium ${row.isTone}`}>{row.isVal}</td>
                  <td className={`px-4 py-2 text-right font-medium ${row.oosTone}`}>{row.oosVal}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>

        <section className="flex flex-col border border-[#DFDCD2] bg-[#FFFFFF]">
          <div className="border-b border-[#DFDCD2] bg-[#FAF9F6] px-4 py-2.5 text-[12px] font-semibold uppercase tracking-[0.06em] text-[#57534E]">
            Historical Stress-Test Windows
          </div>
          <div className="flex-1 divide-y divide-[#ECE9E2]">
            {stress_regimes.map((sr) => (
              <div key={sr.id} className="px-4 py-3">
                <div className="flex items-baseline justify-between gap-2">
                  <div>
                    <span className="text-[13px] font-semibold text-[#141413]">{sr.label}</span>
                    <span className="ml-2 font-mono-num text-[10.5px] text-[#827C73]">
                      {sr.start} to {sr.end}
                    </span>
                  </div>
                  <span className="font-mono-num text-[10.5px] text-[#78716C]">
                    CB active: {sr.cb_active_days}d
                  </span>
                </div>
                <p className="mt-0.5 text-[11.5px] text-[#57534E]">{sr.note}</p>
                <dl className="mt-2.5 grid grid-cols-4 divide-x divide-[#ECE9E2] border-y border-[#ECE9E2] py-1.5 font-mono-num text-[12px]">
                  <div className="pr-2">
                    <dt className="text-[9.5px] uppercase text-[#827C73]">Net Strat</dt>
                    <dd className={`font-semibold ${toneClass(sr.net_return)}`}>{fmtPct(sr.net_return, 2, true)}</dd>
                  </div>
                  <div className="px-2">
                    <dt className="text-[9.5px] uppercase text-[#827C73]">SPY Ret</dt>
                    <dd className={`font-semibold ${toneClass(sr.spy_return)}`}>{fmtPct(sr.spy_return, 2, true)}</dd>
                  </div>
                  <div className="px-2">
                    <dt className="text-[9.5px] uppercase text-[#827C73]">Strat MaxDD</dt>
                    <dd className="font-semibold text-[#B42318]">{fmtPct(sr.max_drawdown, 2)}</dd>
                  </div>
                  <div className="pl-2">
                    <dt className="text-[9.5px] uppercase text-[#827C73]">SPY Beta</dt>
                    <dd className="font-semibold text-[#1B365D]">{fmtNum(sr.realized_beta, 2, true)}</dd>
                  </div>
                </dl>
              </div>
            ))}
          </div>
        </section>
      </div>

      {/* Annual Walk-Forward Chart & Table */}
      <section className="border border-[#DFDCD2] bg-[#FFFFFF] p-4">
        <div className="mb-2 flex flex-wrap items-baseline justify-between gap-2">
          <h3 className="text-[13px] font-semibold text-[#141413]">
            Annual Walk-Forward Performance (* denotes Blind OOS years)
          </h3>
          <span className="font-mono-num text-[10.5px] text-[#78716C]">
            Positive: Forest (IS) / Navy (OOS) · Negative: Rust (IS) / Crimson (OOS) · Stone: SPY
          </span>
        </div>
        <EChartBox option={wfChartOption} height={225} />

        <div className="mt-4 overflow-x-auto">
          <table className="w-full font-mono-num text-[11.5px]">
            <thead>
              <tr className="border-y-[1.5px] border-[#141413] bg-[#FAF9F6] text-[10.5px] uppercase tracking-[0.05em] text-[#57534E]">
                <th className="px-3 py-2 text-left">Year</th>
                <th className="px-3 py-2 text-left font-sans">Split</th>
                <th className="px-3 py-2 text-right">Gross Ret</th>
                <th className="px-3 py-2 text-right">Net Ret</th>
                <th className="px-3 py-2 text-right">SPY Ret</th>
                <th className="px-3 py-2 text-right">Net Sharpe</th>
                <th className="px-3 py-2 text-right">Ann. Vol</th>
                <th className="px-3 py-2 text-right">Max DD</th>
                <th className="px-3 py-2 text-right">SPY Beta</th>
                <th className="px-3 py-2 text-right">Turnover</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#ECE9E2]">
              {walk_forward.map((w) => (
                <tr key={w.year} className="hover:bg-[#FAF9F6]">
                  <td className="px-3 py-1.5 font-semibold text-[#141413]">{w.year}</td>
                  <td className="px-3 py-1.5 font-sans text-[11px]">
                    <span
                      className={
                        w.regime === 'Blind OOS'
                          ? 'font-semibold text-[#1B365D]'
                          : 'text-[#57534E]'
                      }
                    >
                      {w.regime}
                    </span>
                  </td>
                  <td className="px-3 py-1.5 text-right text-[#B45309]">{fmtPct(w.gross_return, 2, true)}</td>
                  <td className={`px-3 py-1.5 text-right font-semibold ${toneClass(w.net_return)}`}>
                    {fmtPct(w.net_return, 2, true)}
                  </td>
                  <td className={`px-3 py-1.5 text-right ${toneClass(w.spy_return)}`}>{fmtPct(w.spy_return, 2, true)}</td>
                  <td className={`px-3 py-1.5 text-right ${toneClass(w.net_sharpe)}`}>{fmtNum(w.net_sharpe, 2)}</td>
                  <td className="px-3 py-1.5 text-right text-[#57534E]">{fmtPct(w.net_vol, 2)}</td>
                  <td className="px-3 py-1.5 text-right text-[#B42318]">{fmtPct(w.max_drawdown, 2)}</td>
                  <td className="px-3 py-1.5 text-right text-[#1B365D]">{fmtNum(w.realized_beta, 2, true)}</td>
                  <td className="px-3 py-1.5 text-right text-[#78716C]">{fmtNum(w.ann_turnover, 1)}x</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
