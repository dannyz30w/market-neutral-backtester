import { useMemo } from 'react';
import type * as echarts from 'echarts';
import { CalendarRange, Flame } from 'lucide-react';
import type { BacktestResponse } from '../types';
import { fmtNum, fmtPct, toneClass } from '../api';
import { EChartBox } from './EChartBox';

interface ValidationTabProps {
  data: BacktestResponse;
}

export function ValidationTab({ data }: ValidationTabProps) {
  const { in_sample, out_of_sample, oos_diagnostics, walk_forward, stress_regimes, is_oos_split_date } = data;

  const wfChartOption = useMemo<echarts.EChartsCoreOption>(
    () => ({
      backgroundColor: 'transparent',
      tooltip: {
        trigger: 'axis',
        axisPointer: { type: 'shadow' },
        backgroundColor: '#0f172a',
        borderColor: '#334155',
        textStyle: { color: '#e2e8f0', fontSize: 11, fontFamily: 'JetBrains Mono' },
      },
      legend: { top: 2, right: 12, textStyle: { color: '#94a3b8', fontSize: 11 } },
      grid: { left: 50, right: 20, top: 30, bottom: 32 },
      xAxis: {
        type: 'category',
        data: walk_forward.map((w) => `${w.year}${w.regime === 'Blind OOS' ? ' (OOS)' : ''}`),
        axisLine: { lineStyle: { color: '#1e293b' } },
        axisLabel: { color: '#94a3b8', fontSize: 10, fontFamily: 'JetBrains Mono' },
      },
      yAxis: {
        type: 'value',
        splitLine: { lineStyle: { color: '#162032' } },
        axisLabel: {
          color: '#64748b',
          fontSize: 10,
          fontFamily: 'JetBrains Mono',
          formatter: (v: number) => `${v.toFixed(0)}%`,
        },
      },
      series: [
        {
          name: 'Net Strategy Return',
          type: 'bar',
          data: walk_forward.map((w) => ({
            value: Number((w.net_return * 100).toFixed(2)),
            itemStyle: {
              color:
                w.regime === 'Blind OOS'
                  ? w.net_return >= 0
                    ? '#38bdf8'
                    : '#fb7185'
                  : w.net_return >= 0
                    ? '#10b981'
                    : '#f43f5e',
            },
          })),
        },
        {
          name: 'SPY Benchmark',
          type: 'bar',
          data: walk_forward.map((w) => Number((w.spy_return * 100).toFixed(2))),
          itemStyle: { color: 'rgba(100, 116, 139, 0.45)' },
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
      isTone: 'text-amber-300',
      oosTone: 'text-amber-300',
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
      isTone: 'text-slate-200',
      oosTone: 'text-slate-200',
    },
    {
      label: 'Max Drawdown (Net)',
      isVal: fmtPct(in_sample.net.max_drawdown, 2),
      oosVal: fmtPct(out_of_sample.net.max_drawdown, 2),
      isTone: 'text-rose-400',
      oosTone: 'text-rose-400',
    },
    {
      label: 'FF6 Alpha (Newey-West)',
      isVal: `${fmtPct(in_sample.attribution_net.alpha_ann, 2, true)} ${in_sample.attribution_net.alpha_sig}`,
      oosVal: `${fmtPct(out_of_sample.attribution_net.alpha_ann, 2, true)} ${out_of_sample.attribution_net.alpha_sig}`,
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
      isTone: 'text-sky-300',
      oosTone: 'text-sky-300',
    },
    {
      label: 'Ann. 1-Way Turnover',
      isVal: `${fmtNum(in_sample.net.ann_turnover, 1)}x`,
      oosVal: `${fmtNum(out_of_sample.net.ann_turnover, 1)}x`,
      isTone: 'text-slate-300',
      oosTone: 'text-slate-300',
    },
    {
      label: '95% Daily Hist. VaR',
      isVal: fmtPct(in_sample.net.var_95_hist, 2),
      oosVal: fmtPct(out_of_sample.net.var_95_hist, 2),
      isTone: 'text-slate-300',
      oosTone: 'text-slate-300',
    },
  ];

  return (
    <div className="space-y-4">
      {/* Header Banner */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-slate-800/80 bg-[#0d131d] px-4 py-3">
        <div>
          <div className="flex items-center gap-2">
            <CalendarRange className="h-4 w-4 text-sky-400" />
            <h2 className="text-sm font-semibold text-white">
              Chronological In-Sample vs. Blind Out-of-Sample & Walk-Forward Validation
            </h2>
          </div>
          <p className="mt-0.5 font-mono-num text-[11px] text-slate-400">
            In-Sample: {in_sample.start_date} → {in_sample.end_date} ({in_sample.trading_days}d) | Blind OOS:{' '}
            {out_of_sample.start_date} → {out_of_sample.end_date} ({out_of_sample.trading_days}d) | Cutoff:{' '}
            {is_oos_split_date}
          </p>
        </div>

        <div className="flex items-center gap-3">
          <div className="rounded-md border border-slate-700/80 bg-[#090d14] px-3 py-1.5 font-mono-num text-xs">
            <span className="text-slate-400">OOS/IS Sharpe Retention: </span>
            <strong
              className={
                oos_diagnostics.sharpe_retention_ratio !== null && oos_diagnostics.sharpe_retention_ratio >= 0.5
                  ? 'text-emerald-400'
                  : 'text-amber-300'
              }
            >
              {oos_diagnostics.sharpe_retention_ratio !== null
                ? `${(oos_diagnostics.sharpe_retention_ratio * 100).toFixed(0)}%`
                : 'N/A'}
            </strong>
          </div>
        </div>
      </div>

      {/* IS vs OOS Comparison Table + Stress Regime Matrix */}
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
        <div className="overflow-x-auto rounded-lg border border-slate-800/90 bg-[#0d131d]">
          <div className="border-b border-slate-800 px-4 py-2.5 text-xs font-semibold uppercase tracking-wider text-slate-200">
            In-Sample vs. Blind Out-of-Sample Scorecard
          </div>
          <table className="w-full font-mono-num text-xs">
            <thead>
              <tr className="border-b border-slate-800 bg-[#0a0f18] text-[11px] text-slate-400">
                <th className="px-4 py-2 text-left font-sans">Metric</th>
                <th className="px-4 py-2 text-right text-emerald-300">In-Sample</th>
                <th className="px-4 py-2 text-right text-sky-300">Blind OOS</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/60">
              {comparisonRows.map((row) => (
                <tr key={row.label} className="hover:bg-slate-800/20">
                  <td className="px-4 py-2 font-sans text-slate-300">{row.label}</td>
                  <td className={`px-4 py-2 text-right font-semibold ${row.isTone}`}>{row.isVal}</td>
                  <td className={`px-4 py-2 text-right font-semibold ${row.oosTone}`}>{row.oosVal}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        {/* Institutional Stress Regimes */}
        <div className="flex flex-col rounded-lg border border-slate-800/90 bg-[#0d131d]">
          <div className="flex items-center gap-2 border-b border-slate-800 px-4 py-2.5 text-xs font-semibold uppercase tracking-wider text-slate-200">
            <Flame className="h-3.5 w-3.5 text-rose-400" />
            Institutional Stress-Test Windows
          </div>
          <div className="flex-1 divide-y divide-slate-800/70">
            {stress_regimes.map((sr) => (
              <div key={sr.id} className="p-3.5">
                <div className="flex items-center justify-between">
                  <div>
                    <span className="text-xs font-semibold text-white">{sr.label}</span>
                    <span className="ml-2 font-mono-num text-[10px] text-slate-500">
                      {sr.start} → {sr.end}
                    </span>
                  </div>
                  <span className="rounded bg-slate-800 px-1.5 py-0.5 font-mono-num text-[10px] text-slate-300">
                    CB Active: {sr.cb_active_days}d
                  </span>
                </div>
                <p className="mt-0.5 text-[11px] text-slate-400">{sr.note}</p>
                <div className="mt-2 grid grid-cols-4 gap-2 font-mono-num text-xs">
                  <div className="rounded bg-[#090d14] px-2 py-1.5">
                    <div className="text-[10px] text-slate-500">Net Strat</div>
                    <div className={`font-semibold ${toneClass(sr.net_return)}`}>{fmtPct(sr.net_return, 2, true)}</div>
                  </div>
                  <div className="rounded bg-[#090d14] px-2 py-1.5">
                    <div className="text-[10px] text-slate-500">SPY Ret</div>
                    <div className={`font-semibold ${toneClass(sr.spy_return)}`}>{fmtPct(sr.spy_return, 2, true)}</div>
                  </div>
                  <div className="rounded bg-[#090d14] px-2 py-1.5">
                    <div className="text-[10px] text-slate-500">Strat MaxDD</div>
                    <div className="font-semibold text-rose-400">{fmtPct(sr.max_drawdown, 2)}</div>
                  </div>
                  <div className="rounded bg-[#090d14] px-2 py-1.5">
                    <div className="text-[10px] text-slate-500">SPY Beta</div>
                    <div className="font-semibold text-sky-300">{fmtNum(sr.realized_beta, 2, true)}</div>
                  </div>
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* Annual Walk-Forward Chart & Table */}
      <div className="rounded-lg border border-slate-800/90 bg-[#0d131d] p-4">
        <div className="mb-2 flex items-center justify-between">
          <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-200">
            Annual Walk-Forward Performance (Green = In-Sample, Sky = Blind OOS)
          </h3>
        </div>
        <EChartBox option={wfChartOption} height={240} />

        <div className="mt-3 overflow-x-auto">
          <table className="w-full font-mono-num text-xs">
            <thead>
              <tr className="border-y border-slate-800 bg-[#0a0f18] text-[11px] text-slate-400">
                <th className="px-3 py-2 text-left">Year</th>
                <th className="px-3 py-2 text-left">Regime</th>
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
            <tbody className="divide-y divide-slate-800/50">
              {walk_forward.map((w) => (
                <tr key={w.year} className="hover:bg-slate-800/20">
                  <td className="px-3 py-1.5 font-semibold text-slate-200">{w.year}</td>
                  <td className="px-3 py-1.5">
                    <span
                      className={`rounded px-1.5 py-0.5 text-[10px] ${
                        w.regime === 'Blind OOS'
                          ? 'bg-sky-500/15 text-sky-300'
                          : 'bg-emerald-500/15 text-emerald-300'
                      }`}
                    >
                      {w.regime}
                    </span>
                  </td>
                  <td className="px-3 py-1.5 text-right text-amber-300">{fmtPct(w.gross_return, 2, true)}</td>
                  <td className={`px-3 py-1.5 text-right font-semibold ${toneClass(w.net_return)}`}>
                    {fmtPct(w.net_return, 2, true)}
                  </td>
                  <td className={`px-3 py-1.5 text-right ${toneClass(w.spy_return)}`}>{fmtPct(w.spy_return, 2, true)}</td>
                  <td className={`px-3 py-1.5 text-right ${toneClass(w.net_sharpe)}`}>{fmtNum(w.net_sharpe, 2)}</td>
                  <td className="px-3 py-1.5 text-right text-slate-300">{fmtPct(w.net_vol, 2)}</td>
                  <td className="px-3 py-1.5 text-right text-rose-400">{fmtPct(w.max_drawdown, 2)}</td>
                  <td className="px-3 py-1.5 text-right text-sky-300">{fmtNum(w.realized_beta, 2, true)}</td>
                  <td className="px-3 py-1.5 text-right text-slate-400">{fmtNum(w.ann_turnover, 1)}x</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
