import { useMemo, useState } from 'react';
import type * as echarts from 'echarts';
import { AlertTriangle, Layers, Shield, TrendingUp } from 'lucide-react';
import type { BacktestParams, BacktestResponse } from '../types';
import { fmtBps, fmtNum, fmtPct, toneClass } from '../api';
import { EChartBox } from './EChartBox';

interface OverviewTabProps {
  data: BacktestResponse;
  params: BacktestParams;
}

function KpiCard({
  label,
  value,
  sub,
  valueClass = 'text-slate-100',
}: {
  label: string;
  value: string;
  sub: string;
  valueClass?: string;
}) {
  return (
    <div className="rounded-lg border border-slate-800/90 bg-[#0d131d] px-3.5 py-3">
      <div className="text-[11px] font-medium uppercase tracking-wider text-slate-400">{label}</div>
      <div className={`mt-1 font-mono-num text-xl font-bold tracking-tight ${valueClass}`}>{value}</div>
      <div className="mt-1 font-mono-num text-[11px] text-slate-500">{sub}</div>
    </div>
  );
}

/** Extract contiguous date intervals where a boolean predicate holds (for ECharts markArea). */
function extractIntervals(
  series: BacktestResponse['timeseries'],
  pred: (pt: BacktestResponse['timeseries'][number]) => boolean,
): Array<[{ xAxis: string }, { xAxis: string }]> {
  const ranges: Array<[{ xAxis: string }, { xAxis: string }]> = [];
  let start: string | null = null;
  for (let i = 0; i < series.length; i++) {
    const active = pred(series[i]);
    if (active && start === null) {
      start = series[i].date;
    } else if (!active && start !== null) {
      ranges.push([{ xAxis: start }, { xAxis: series[i - 1].date }]);
      start = null;
    }
  }
  if (start !== null && series.length > 0) {
    ranges.push([{ xAxis: start }, { xAxis: series[series.length - 1].date }]);
  }
  return ranges;
}

export function OverviewTab({ data, params }: OverviewTabProps) {
  const [logScale, setLogScale] = useState(false);
  const [showSpy, setShowSpy] = useState(false);
  const { summary, timeseries, is_oos_split_date } = data;
  const { net, gross, spy, cost_drag, attribution_net } = summary;

  const dates = useMemo(() => timeseries.map((d) => d.date), [timeseries]);

  // Build shaded areas for Circuit Breaker active days
  const cbAreas = useMemo(() => extractIntervals(timeseries, (p) => p.cb_active), [timeseries]);

  // Check if IS/OOS split date lies within visible timeseries range
  const splitMarkerDate = useMemo(() => {
    if (!timeseries.length) return null;
    const first = timeseries[0].date;
    const last = timeseries[timeseries.length - 1].date;
    if (is_oos_split_date <= first || is_oos_split_date >= last) return null;
    const match = timeseries.find((p) => p.date >= is_oos_split_date);
    return match ? match.date : null;
  }, [timeseries, is_oos_split_date]);

  const equityOption = useMemo<echarts.EChartsCoreOption>(() => {
    const markAreaData: Array<Array<Record<string, unknown>>> = [];
    for (const [s, e] of cbAreas) {
      markAreaData.push([
        { xAxis: s.xAxis, itemStyle: { color: 'rgba(244, 63, 94, 0.14)' } },
        { xAxis: e.xAxis },
      ]);
    }
    return {
      backgroundColor: 'transparent',
      tooltip: {
        trigger: 'axis',
        backgroundColor: '#0f172a',
        borderColor: '#334155',
        textStyle: { color: '#e2e8f0', fontSize: 11, fontFamily: 'JetBrains Mono' },
        valueFormatter: (val: unknown) => (typeof val === 'number' ? `${val.toFixed(3)}x` : String(val)),
      },
      legend: {
        top: 2,
        right: 12,
        textStyle: { color: '#94a3b8', fontSize: 11 },
        itemWidth: 14,
        itemHeight: 8,
      },
      grid: { left: 56, right: showSpy ? 54 : 22, top: 38, bottom: 28 },
      xAxis: {
        type: 'category',
        data: dates,
        axisLine: { lineStyle: { color: '#1e293b' } },
        axisLabel: { color: '#64748b', fontSize: 10, fontFamily: 'JetBrains Mono' },
      },
      yAxis: showSpy
        ? [
            {
              type: logScale ? 'log' : 'value',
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
              type: logScale ? 'log' : 'value',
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
            type: logScale ? 'log' : 'value',
            scale: true,
            splitLine: { lineStyle: { color: '#162032' } },
            axisLabel: {
              color: '#64748b',
              fontSize: 10,
              fontFamily: 'JetBrains Mono',
              formatter: (v: number) => `${v.toFixed(2)}x`,
            },
          },
      series: [
        {
          name: 'Net Strategy (After Costs)',
          type: 'line',
          yAxisIndex: 0,
          data: timeseries.map((p) => p.eq_net),
          showSymbol: false,
          lineStyle: { width: 2.2, color: '#10b981' },
          itemStyle: { color: '#10b981' },
          markLine: splitMarkerDate
            ? {
                silent: true,
                symbol: ['none', 'none'],
                lineStyle: { color: '#38bdf8', type: 'dashed', width: 1.2 },
                label: {
                  formatter: 'Blind OOS →',
                  color: '#38bdf8',
                  fontSize: 10,
                  position: 'insideEndTop',
                },
                data: [{ xAxis: splitMarkerDate }],
              }
            : undefined,
          markArea: markAreaData.length > 0 ? { silent: true, data: markAreaData } : undefined,
        },
        {
          name: 'Gross Strategy (Pre-Costs)',
          type: 'line',
          yAxisIndex: 0,
          data: timeseries.map((p) => p.eq_gross),
          showSymbol: false,
          lineStyle: { width: 1.8, type: 'dashed', color: '#f59e0b' },
          itemStyle: { color: '#f59e0b' },
        },
        ...(showSpy
          ? [
              {
                name: 'SPY Benchmark (Right)',
                type: 'line',
                yAxisIndex: 1,
                data: timeseries.map((p) => p.eq_spy),
                showSymbol: false,
                lineStyle: { width: 1.3, color: '#64748b', opacity: 0.8 },
                itemStyle: { color: '#64748b' },
              },
            ]
          : []),
      ],
    };
  }, [dates, timeseries, logScale, showSpy, cbAreas, splitMarkerDate]);

  const drawdownOption = useMemo<echarts.EChartsCoreOption>(() => {
    const triggerLine = params.circuit_breaker ? -params.cb_trigger_dd * 100 : null;
    return {
      backgroundColor: 'transparent',
      tooltip: {
        trigger: 'axis',
        backgroundColor: '#0f172a',
        borderColor: '#334155',
        textStyle: { color: '#e2e8f0', fontSize: 11, fontFamily: 'JetBrains Mono' },
        valueFormatter: (val: unknown) => (typeof val === 'number' ? `${val.toFixed(2)}%` : String(val)),
      },
      legend: {
        top: 2,
        right: 12,
        itemWidth: 12,
        itemGap: 12,
        textStyle: { color: '#94a3b8', fontSize: 11 },
      },
      grid: { left: 56, right: 22, top: 38, bottom: 26 },
      xAxis: {
        type: 'category',
        data: dates,
        axisLine: { lineStyle: { color: '#1e293b' } },
        axisLabel: { color: '#64748b', fontSize: 10, fontFamily: 'JetBrains Mono' },
      },
      yAxis: {
        type: 'value',
        max: 0,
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
          name: 'Net DD',
          type: 'line',
          data: timeseries.map((p) => p.dd_net),
          showSymbol: false,
          lineStyle: { width: 1.8, color: '#f43f5e' },
          itemStyle: { color: '#f43f5e' },
          areaStyle: { color: 'rgba(244, 63, 94, 0.16)' },
          markLine:
            triggerLine !== null
              ? {
                  silent: true,
                  symbol: ['none', 'none'],
                  lineStyle: { color: '#fb7185', type: 'dotted', width: 1.3 },
                  label: {
                    formatter: `CB Trigger (${triggerLine.toFixed(0)}%)`,
                    color: '#fda4af',
                    fontSize: 10,
                    position: 'insideEndBottom',
                  },
                  data: [{ yAxis: triggerLine }],
                }
              : undefined,
        },
        {
          name: 'Gross DD',
          type: 'line',
          data: timeseries.map((p) => p.dd_gross),
          showSymbol: false,
          lineStyle: { width: 1.2, type: 'dashed', color: '#f59e0b' },
          itemStyle: { color: '#f59e0b' },
        },
        {
          name: 'SPY DD',
          type: 'line',
          data: timeseries.map((p) => p.dd_spy),
          showSymbol: false,
          lineStyle: { width: 1.1, color: '#475569' },
          itemStyle: { color: '#475569' },
        },
      ],
    };
  }, [dates, timeseries, params.circuit_breaker, params.cb_trigger_dd]);

  const rollingSharpeOption = useMemo<echarts.EChartsCoreOption>(
    () => ({
      backgroundColor: 'transparent',
      tooltip: {
        trigger: 'axis',
        backgroundColor: '#0f172a',
        borderColor: '#334155',
        textStyle: { color: '#e2e8f0', fontSize: 11, fontFamily: 'JetBrains Mono' },
      },
      legend: { top: 2, right: 12, textStyle: { color: '#94a3b8', fontSize: 11 } },
      grid: { left: 46, right: 18, top: 30, bottom: 26 },
      xAxis: {
        type: 'category',
        data: dates,
        axisLine: { lineStyle: { color: '#1e293b' } },
        axisLabel: { color: '#64748b', fontSize: 10, fontFamily: 'JetBrains Mono' },
      },
      yAxis: {
        type: 'value',
        splitLine: { lineStyle: { color: '#162032' } },
        axisLabel: { color: '#64748b', fontSize: 10, fontFamily: 'JetBrains Mono' },
      },
      series: [
        {
          name: '252d Net Sharpe',
          type: 'line',
          data: timeseries.map((p) => (p.rolling_sharpe_net !== null ? Number(p.rolling_sharpe_net.toFixed(2)) : null)),
          showSymbol: false,
          lineStyle: { width: 1.8, color: '#10b981' },
          itemStyle: { color: '#10b981' },
          markLine: {
            silent: true,
            symbol: ['none', 'none'],
            lineStyle: { color: '#334155', type: 'dashed' },
            data: [{ yAxis: 0 }],
          },
        },
        {
          name: '252d Gross Sharpe',
          type: 'line',
          data: timeseries.map((p) =>
            p.rolling_sharpe_gross !== null ? Number(p.rolling_sharpe_gross.toFixed(2)) : null,
          ),
          showSymbol: false,
          lineStyle: { width: 1.2, type: 'dashed', color: '#f59e0b' },
          itemStyle: { color: '#f59e0b' },
        },
      ],
    }),
    [dates, timeseries],
  );

  const rollingBetaOption = useMemo<echarts.EChartsCoreOption>(
    () => ({
      backgroundColor: 'transparent',
      tooltip: {
        trigger: 'axis',
        backgroundColor: '#0f172a',
        borderColor: '#334155',
        textStyle: { color: '#e2e8f0', fontSize: 11, fontFamily: 'JetBrains Mono' },
      },
      legend: { top: 2, right: 12, textStyle: { color: '#94a3b8', fontSize: 11 } },
      grid: { left: 46, right: 24, top: 34, bottom: 26 },
      xAxis: {
        type: 'category',
        data: dates,
        axisLine: { lineStyle: { color: '#1e293b' } },
        axisLabel: { color: '#64748b', fontSize: 10, fontFamily: 'JetBrains Mono' },
      },
      yAxis: {
        type: 'value',
        splitLine: { lineStyle: { color: '#162032' } },
        axisLabel: { color: '#64748b', fontSize: 10, fontFamily: 'JetBrains Mono' },
      },
      series: [
        {
          name: '126d Realized SPY Beta',
          type: 'line',
          data: timeseries.map((p) => (p.rolling_beta_spy !== null ? Number(p.rolling_beta_spy.toFixed(3)) : null)),
          showSymbol: false,
          lineStyle: { width: 1.8, color: '#38bdf8' },
          itemStyle: { color: '#38bdf8' },
          markLine: {
            silent: true,
            symbol: ['none', 'none'],
            lineStyle: { color: '#10b981', type: 'dashed', width: 1.2 },
            label: { formatter: 'β = 0', color: '#10b981', fontSize: 10, position: 'insideEndTop' },
            data: [{ yAxis: 0 }],
          },
        },
        {
          name: 'Ex-Ante Book Beta',
          type: 'line',
          data: timeseries.map((p) => Number(p.ex_ante_beta.toFixed(3))),
          showSymbol: false,
          lineStyle: { width: 1.2, type: 'dotted', color: '#a78bfa' },
          itemStyle: { color: '#a78bfa' },
        },
      ],
    }),
    [dates, timeseries],
  );

  return (
    <div className="space-y-4">
      {/* Strategy Description Strip */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-slate-800/80 bg-[#0d131d] px-4 py-2.5">
        <div>
          <div className="flex items-center gap-2">
            <h2 className="text-sm font-semibold text-white">{data.strategy.name}</h2>
            <span className="rounded bg-slate-800 px-2 py-0.5 font-mono-num text-[10px] text-slate-300">
              {data.active_window}
            </span>
          </div>
          <p className="mt-0.5 text-xs text-slate-400">{data.strategy.description}</p>
        </div>
        <div className="flex items-center gap-4 font-mono-num text-[11px] text-slate-400">
          <span>
            Window: <strong className="text-slate-200">{summary.start_date}</strong> →{' '}
            <strong className="text-slate-200">{summary.end_date}</strong> ({summary.trading_days}d)
          </span>
        </div>
      </div>

      {/* 8-Card Institutional KPI Grid */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <KpiCard
          label="Net Sharpe Ratio"
          value={fmtNum(net.sharpe, 2)}
          sub={`Gross: ${fmtNum(gross.sharpe, 2)} | SPY: ${fmtNum(spy.sharpe, 2)}`}
          valueClass={toneClass(net.sharpe)}
        />
        <KpiCard
          label="Net CAGR (Spread)"
          value={fmtPct(net.cagr, 2, true)}
          sub={`Gross: ${fmtPct(gross.cagr, 2, true)} | Drag: -${fmtPct(cost_drag.total_cost_ann, 2)}/yr`}
          valueClass={toneClass(net.cagr)}
        />
        <KpiCard
          label="FF6 Alpha (Newey-West)"
          value={`${fmtPct(attribution_net.alpha_ann, 2, true)} ${attribution_net.alpha_sig}`}
          sub={`t-stat: ${fmtNum(attribution_net.alpha_tstat, 2)} | p=${fmtNum(attribution_net.alpha_pvalue, 3)}`}
          valueClass={toneClass(attribution_net.alpha_ann)}
        />
        <KpiCard
          label="Max Drawdown (Net)"
          value={fmtPct(net.max_drawdown, 2)}
          sub={`Gross: ${fmtPct(gross.max_drawdown, 2)} | SPY: ${fmtPct(spy.max_drawdown, 2)}`}
          valueClass="text-rose-400"
        />
        <KpiCard
          label="Realized SPY Beta"
          value={fmtNum(net.realized_beta_spy, 3, true)}
          sub={`Ann. Vol: ${fmtPct(net.ann_vol, 2)} | IR: ${fmtNum(attribution_net.information_ratio, 2)}`}
          valueClass={Math.abs(net.realized_beta_spy) < 0.12 ? 'text-emerald-400' : 'text-amber-300'}
        />
        <KpiCard
          label="Sortino / Calmar"
          value={`${fmtNum(net.sortino, 2)} / ${fmtNum(net.calmar, 2)}`}
          sub={`Hit Rate: ${fmtPct(net.hit_rate, 1)} | Gross Exp: ${fmtNum(net.avg_gross_exposure, 2)}x`}
        />
        <KpiCard
          label="Ann. 1-Way Turnover"
          value={`${fmtNum(net.ann_turnover, 1)}x`}
          sub={`Tx: ${fmtBps(cost_drag.tx_cost_ann)}/yr | Borrow: ${fmtBps(cost_drag.borrow_cost_ann)}/yr`}
          valueClass="text-amber-300"
        />
        <KpiCard
          label="95% Daily VaR (Hist / Param)"
          value={`${fmtPct(net.var_95_hist, 2)} / ${fmtPct(net.var_95_param, 2)}`}
          sub={`95% CVaR: ${fmtPct(net.cvar_95_hist, 2)} | Net Exp: ${fmtPct(net.avg_net_exposure, 3, true)}`}
        />
      </div>

      {/* Primary Equity Curve Card */}
      <div className="rounded-lg border border-slate-800/90 bg-[#0d131d] p-4">
        <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <TrendingUp className="h-4 w-4 text-emerald-400" />
            <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-200">
              Cumulative Equity Curve — Gross vs. Net Spread{showSpy ? ' vs. SPY (Right Axis)' : ''}
            </h3>
            {cost_drag.circuit_breaker_days > 0 && (
              <span className="flex items-center gap-1 rounded bg-rose-500/15 px-2 py-0.5 font-mono-num text-[10px] text-rose-300">
                <AlertTriangle className="h-3 w-3" />
                Red Shaded = Circuit Breaker Active ({cost_drag.circuit_breaker_days}d /{' '}
                {cost_drag.circuit_breaker_pct}%)
              </span>
            )}
          </div>
          <div className="flex items-center gap-2">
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
            <div className="flex items-center gap-1 rounded border border-slate-800 bg-[#090d14] p-0.5 text-[11px]">
              <button
                type="button"
                onClick={() => setLogScale(false)}
                className={`rounded px-2 py-0.5 ${
                  !logScale ? 'bg-slate-800 text-white' : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                Linear
              </button>
              <button
                type="button"
                onClick={() => setLogScale(true)}
                className={`rounded px-2 py-0.5 ${
                  logScale ? 'bg-slate-800 text-white' : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                Log
              </button>
            </div>
          </div>
        </div>
        <EChartBox option={equityOption} height={330} />
      </div>

      {/* Underwater Drawdown Chart */}
      <div className="rounded-lg border border-slate-800/90 bg-[#0d131d] p-4">
        <div className="mb-2 flex items-center justify-between">
          <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-200">
            Underwater Drawdown Curve (Peak-to-Trough)
          </h3>
          <span className="font-mono-num text-[11px] text-slate-500">
            Net Max DD: {fmtPct(net.max_drawdown, 2)} vs SPY {fmtPct(spy.max_drawdown, 2)}
          </span>
        </div>
        <EChartBox option={drawdownOption} height={210} />
      </div>

      {/* Dual Rolling Diagnostics */}
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
        <div className="rounded-lg border border-slate-800/90 bg-[#0d131d] p-4">
          <h3 className="mb-2 text-xs font-semibold uppercase tracking-wider text-slate-200">
            Rolling 252-Day Sharpe Ratio (Gross vs. Net)
          </h3>
          <EChartBox option={rollingSharpeOption} height={225} />
        </div>
        <div className="rounded-lg border border-slate-800/90 bg-[#0d131d] p-4">
          <h3 className="mb-2 text-xs font-semibold uppercase tracking-wider text-slate-200">
            Rolling 126-Day Realized SPY Beta vs. Ex-Ante Book Beta
          </h3>
          <EChartBox option={rollingBetaOption} height={225} />
        </div>
      </div>

      {/* Pod-Shop Friction & Neutrality Compliance Strip */}
      <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
        <div className="rounded-lg border border-slate-800/90 bg-[#0d131d] p-3.5">
          <div className="mb-2 flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-slate-300">
            <Layers className="h-3.5 w-3.5 text-amber-400" />
            Execution Friction & Short Borrow Tier Breakdown
          </div>
          <div className="grid grid-cols-3 gap-2 font-mono-num text-xs">
            <div className="rounded bg-[#090d14] p-2">
              <div className="text-[10px] text-slate-500">Slippage + Comm</div>
              <div className="mt-0.5 text-amber-300">{fmtPct(cost_drag.tx_cost_ann, 2)}/yr</div>
            </div>
            <div className="rounded bg-[#090d14] p-2">
              <div className="text-[10px] text-slate-500">Short Borrow Drag</div>
              <div className="mt-0.5 text-amber-300">{fmtPct(cost_drag.borrow_cost_ann, 2)}/yr</div>
            </div>
            <div className="rounded bg-[#090d14] p-2">
              <div className="text-[10px] text-slate-500">Total Cost Drag</div>
              <div className="mt-0.5 text-rose-300">{fmtPct(cost_drag.total_cost_ann, 2)}/yr</div>
            </div>
          </div>
          <div className="mt-2.5 flex items-center gap-3 font-mono-num text-[11px] text-slate-400">
            <span>Short Book Tiers:</span>
            <span className="text-emerald-400">GC {cost_drag.borrow_tiers.gc_pct}%</span>
            <span className="text-amber-300">Warm {cost_drag.borrow_tiers.warm_pct}%</span>
            <span className="text-rose-400">HTB {cost_drag.borrow_tiers.htb_pct}%</span>
          </div>
        </div>

        <div className="rounded-lg border border-slate-800/90 bg-[#0d131d] p-3.5">
          <div className="mb-2 flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-slate-300">
            <Shield className="h-3.5 w-3.5 text-emerald-400" />
            Portfolio Risk & Constraint Compliance
          </div>
          <div className="grid grid-cols-3 gap-2 font-mono-num text-xs">
            <div className="rounded bg-[#090d14] p-2">
              <div className="text-[10px] text-slate-500">Avg Gross / Net</div>
              <div className="mt-0.5 text-slate-100">
                {fmtNum(net.avg_gross_exposure, 2)}x / {fmtPct(net.avg_net_exposure, 2, true)}
              </div>
            </div>
            <div
              className="rounded bg-[#090d14] p-2"
              title="Single-name cap is enforced strictly on rebalance dates; weights drift between rebalances."
            >
              <div className="text-[10px] text-slate-500">Max Wt (Rebal / Drift)</div>
              <div className="mt-0.5 text-slate-100">
                {fmtPct(net.max_rebalance_weight ?? net.max_single_weight, 2)} / {fmtPct(net.max_single_weight, 2)}
              </div>
            </div>
            <div className="rounded bg-[#090d14] p-2">
              <div className="text-[10px] text-slate-500">CB Active Days</div>
              <div className="mt-0.5 text-slate-100">
                {cost_drag.circuit_breaker_days}d ({cost_drag.circuit_breaker_pct}%)
              </div>
            </div>
          </div>
          <div className="mt-2.5 text-[11px] text-slate-400">
            Caps bind strictly on rebalance dates (weights drift inter-rebalance). Self-financing L/S spreads (
            <code className="text-slate-300">∑w=0</code>) are excess returns over cash; RF is not double-subtracted.
          </div>
        </div>
      </div>
    </div>
  );
}
