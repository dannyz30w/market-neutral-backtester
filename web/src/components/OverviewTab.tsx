import { useMemo, useState } from 'react';
import type * as echarts from 'echarts';
import type { BacktestParams, BacktestResponse } from '../types';
import { EDITORIAL_TOOLTIP, fmtBps, fmtNum, fmtPct, toneClass } from '../api';
import { EChartBox } from './EChartBox';

interface OverviewTabProps {
  data: BacktestResponse;
  params: BacktestParams;
}

function MetricCell({
  label,
  value,
  sub,
  valueClass = 'text-[#141413]',
}: {
  label: string;
  value: string;
  sub: string;
  valueClass?: string;
}) {
  return (
    <div className="bg-[#FFFFFF] px-4 py-3">
      <div className="text-[10.5px] font-medium uppercase tracking-[0.06em] text-[#78716C]">{label}</div>
      <div className={`mt-1 font-mono-num text-[19px] font-semibold tracking-tight ${valueClass}`}>{value}</div>
      <div className="mt-0.5 font-mono-num text-[10.5px] text-[#78716C]">{sub}</div>
    </div>
  );
}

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

const SLEEVE_LABELS: Record<string, string> = {
  momentum_12_1: '12–1M Momentum',
  reversal_st: 'ST Reversal',
  low_vol_idio: 'Idio Low-Vol',
  quality_pit: 'PIT Quality',
};

const SLEEVE_INK: Record<string, string> = {
  momentum_12_1: '#1B365D',
  reversal_st: '#B45309',
  low_vol_idio: '#2B6CB0',
  quality_pit: '#881337',
};

export function OverviewTab({ data, params }: OverviewTabProps) {
  const [logScale, setLogScale] = useState(false);
  const [showSpy, setShowSpy] = useState(false);
  const { summary, timeseries, is_oos_split_date, pod_details } = data;
  const { net, gross, spy, cost_drag, attribution_net } = summary;

  const dates = useMemo(() => timeseries.map((d) => d.date), [timeseries]);
  const cbAreas = useMemo(() => extractIntervals(timeseries, (p) => p.cb_active), [timeseries]);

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
        { xAxis: s.xAxis, itemStyle: { color: 'rgba(180, 35, 24, 0.08)' } },
        { xAxis: e.xAxis },
      ]);
    }
    const spreadVals = timeseries.flatMap((p) => [p.eq_net, p.eq_gross]).filter((v) => Number.isFinite(v) && v > 0);
    const minSpread = spreadVals.length ? Math.min(...spreadVals) : 0.9;
    const maxSpread = spreadVals.length ? Math.max(...spreadVals) : 1.1;
    const spreadSpan = maxSpread - minSpread;
    const spreadDecimals = spreadSpan < 0.12 ? 3 : 2;
    const logMinSpread = Math.max(0.05, Number((minSpread * 0.985).toFixed(3)));
    const logMaxSpread = Number((maxSpread * 1.015).toFixed(3));

    const spyVals = timeseries.map((p) => p.eq_spy).filter((v) => Number.isFinite(v) && v > 0);
    const logMinSpy = spyVals.length ? Math.max(0.05, Number((Math.min(...spyVals) * 0.96).toFixed(2))) : 0.5;
    const logMaxSpy = spyVals.length ? Number((Math.max(...spyVals) * 1.04).toFixed(2)) : 5.0;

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
        textStyle: { color: '#57534E', fontSize: 11, fontFamily: 'IBM Plex Sans' },
        itemWidth: 16,
        itemHeight: 8,
        itemGap: 16,
      },
      grid: { left: spreadDecimals === 3 ? 58 : 52, right: showSpy ? 52 : 16, top: 34, bottom: 26 },
      xAxis: {
        type: 'category',
        data: dates,
        axisLine: { lineStyle: { color: '#C9C4B8' } },
        axisTick: { lineStyle: { color: '#C9C4B8' } },
        axisLabel: { color: '#78716C', fontSize: 10, fontFamily: 'IBM Plex Mono' },
      },
      yAxis: showSpy
        ? [
            {
              type: logScale ? 'log' : 'value',
              scale: true,
              ...(logScale ? { min: logMinSpread, max: logMaxSpread } : {}),
              splitLine: { lineStyle: { color: '#ECE9E2', type: 'dashed' } },
              axisLabel: {
                color: '#78716C',
                fontSize: 10,
                fontFamily: 'IBM Plex Mono',
                formatter: (v: number) => `${v.toFixed(spreadDecimals)}x`,
              },
            },
            {
              type: logScale ? 'log' : 'value',
              scale: true,
              ...(logScale ? { min: logMinSpy, max: logMaxSpy } : {}),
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
            type: logScale ? 'log' : 'value',
            scale: true,
            ...(logScale ? { min: logMinSpread, max: logMaxSpread } : {}),
            splitLine: { lineStyle: { color: '#ECE9E2', type: 'dashed' } },
            axisLabel: {
              color: '#78716C',
              fontSize: 10,
              fontFamily: 'IBM Plex Mono',
              formatter: (v: number) => `${v.toFixed(spreadDecimals)}x`,
            },
          },
      series: [
        {
          name: 'Net Strategy (After Costs)',
          type: 'line',
          yAxisIndex: 0,
          data: timeseries.map((p) => p.eq_net),
          showSymbol: false,
          lineStyle: { width: 2.0, color: '#0F6B4A' },
          itemStyle: { color: '#0F6B4A' },
          markLine: splitMarkerDate
            ? {
                silent: true,
                symbol: ['none', 'none'],
                lineStyle: { color: '#1B365D', type: 'dashed', width: 1.1 },
                label: {
                  formatter: 'Blind OOS →',
                  color: '#1B365D',
                  fontSize: 10,
                  fontFamily: 'IBM Plex Mono',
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
          lineStyle: { width: 1.6, type: 'dashed', color: '#B45309' },
          itemStyle: { color: '#B45309' },
        },
        ...(showSpy
          ? [
              {
                name: 'SPY Benchmark (Right)',
                type: 'line',
                yAxisIndex: 1,
                data: timeseries.map((p) => p.eq_spy),
                showSymbol: false,
                lineStyle: { width: 1.25, color: '#827C73', opacity: 0.75 },
                itemStyle: { color: '#827C73' },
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
        ...EDITORIAL_TOOLTIP,
        trigger: 'axis',
        valueFormatter: (val: unknown) => (typeof val === 'number' ? `${val.toFixed(2)}%` : String(val)),
      },
      legend: {
        top: 0,
        left: 0,
        itemWidth: 14,
        itemGap: 14,
        textStyle: { color: '#57534E', fontSize: 11, fontFamily: 'IBM Plex Sans' },
      },
      grid: { left: 52, right: 16, top: 34, bottom: 24 },
      xAxis: {
        type: 'category',
        data: dates,
        axisLine: { lineStyle: { color: '#C9C4B8' } },
        axisLabel: { color: '#78716C', fontSize: 10, fontFamily: 'IBM Plex Mono' },
      },
      yAxis: {
        type: 'value',
        max: 0,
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
          name: 'Net Drawdown',
          type: 'line',
          data: timeseries.map((p) => p.dd_net),
          showSymbol: false,
          lineStyle: { width: 1.7, color: '#B42318' },
          itemStyle: { color: '#B42318' },
          areaStyle: { color: 'rgba(180, 35, 24, 0.09)' },
          markLine:
            triggerLine !== null
              ? {
                  silent: true,
                  symbol: ['none', 'none'],
                  lineStyle: { color: '#B42318', type: 'dotted', width: 1.2 },
                  label: {
                    formatter: `CB trigger (${triggerLine.toFixed(0)}%)`,
                    color: '#B42318',
                    fontSize: 10,
                    fontFamily: 'IBM Plex Mono',
                    position: 'insideEndBottom',
                  },
                  data: [{ yAxis: triggerLine }],
                }
              : undefined,
        },
        {
          name: 'Gross Drawdown',
          type: 'line',
          data: timeseries.map((p) => p.dd_gross),
          showSymbol: false,
          lineStyle: { width: 1.2, type: 'dashed', color: '#B45309' },
          itemStyle: { color: '#B45309' },
        },
        {
          name: 'SPY Drawdown',
          type: 'line',
          data: timeseries.map((p) => p.dd_spy),
          showSymbol: false,
          lineStyle: { width: 1.1, color: '#A8A29E' },
          itemStyle: { color: '#A8A29E' },
        },
      ],
    };
  }, [dates, timeseries, params.circuit_breaker, params.cb_trigger_dd]);

  const rollingSharpeOption = useMemo<echarts.EChartsCoreOption>(
    () => ({
      backgroundColor: 'transparent',
      tooltip: { ...EDITORIAL_TOOLTIP, trigger: 'axis' },
      legend: { top: 0, left: 0, textStyle: { color: '#57534E', fontSize: 11, fontFamily: 'IBM Plex Sans' } },
      grid: { left: 44, right: 16, top: 32, bottom: 24 },
      xAxis: {
        type: 'category',
        data: dates,
        axisLine: { lineStyle: { color: '#C9C4B8' } },
        axisLabel: { color: '#78716C', fontSize: 10, fontFamily: 'IBM Plex Mono' },
      },
      yAxis: {
        type: 'value',
        splitLine: { lineStyle: { color: '#ECE9E2', type: 'dashed' } },
        axisLabel: { color: '#78716C', fontSize: 10, fontFamily: 'IBM Plex Mono' },
      },
      series: [
        {
          name: '252d Net Sharpe',
          type: 'line',
          data: timeseries.map((p) => (p.rolling_sharpe_net !== null ? Number(p.rolling_sharpe_net.toFixed(2)) : null)),
          showSymbol: false,
          lineStyle: { width: 1.7, color: '#0F6B4A' },
          itemStyle: { color: '#0F6B4A' },
          markLine: {
            silent: true,
            symbol: ['none', 'none'],
            label: { show: false },
            lineStyle: { color: '#A8A29E', type: 'solid', width: 1 },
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
          lineStyle: { width: 1.2, type: 'dashed', color: '#B45309' },
          itemStyle: { color: '#B45309' },
        },
      ],
    }),
    [dates, timeseries],
  );

  const rollingBetaOption = useMemo<echarts.EChartsCoreOption>(
    () => ({
      backgroundColor: 'transparent',
      tooltip: { ...EDITORIAL_TOOLTIP, trigger: 'axis' },
      legend: { top: 0, left: 0, textStyle: { color: '#57534E', fontSize: 11, fontFamily: 'IBM Plex Sans' } },
      grid: { left: 46, right: 20, top: 32, bottom: 24 },
      xAxis: {
        type: 'category',
        data: dates,
        axisLine: { lineStyle: { color: '#C9C4B8' } },
        axisLabel: { color: '#78716C', fontSize: 10, fontFamily: 'IBM Plex Mono' },
      },
      yAxis: {
        type: 'value',
        splitLine: { lineStyle: { color: '#ECE9E2', type: 'dashed' } },
        axisLabel: { color: '#78716C', fontSize: 10, fontFamily: 'IBM Plex Mono' },
      },
      series: [
        {
          name: '126d Realized SPY Beta',
          type: 'line',
          data: timeseries.map((p) => (p.rolling_beta_spy !== null ? Number(p.rolling_beta_spy.toFixed(3)) : null)),
          showSymbol: false,
          lineStyle: { width: 1.7, color: '#1B365D' },
          itemStyle: { color: '#1B365D' },
          markLine: {
            silent: true,
            symbol: ['none', 'none'],
            label: { show: false },
            lineStyle: { color: '#0F6B4A', type: 'dashed', width: 1.1 },
            data: [{ yAxis: 0 }],
          },
        },
        {
          name: 'Ex-Ante Book Beta',
          type: 'line',
          data: timeseries.map((p) => Number(p.ex_ante_beta.toFixed(3))),
          showSymbol: false,
          lineStyle: { width: 1.2, type: 'dotted', color: '#78716C' },
          itemStyle: { color: '#78716C' },
        },
      ],
    }),
    [dates, timeseries],
  );

  const podWeightOption = useMemo<echarts.EChartsCoreOption | null>(() => {
    if (!pod_details || !pod_details.weight_history?.length) return null;
    const wDates = pod_details.weight_history.map((r) => String(r.date));
    return {
      backgroundColor: 'transparent',
      tooltip: {
        ...EDITORIAL_TOOLTIP,
        trigger: 'axis',
        valueFormatter: (val: unknown) => (typeof val === 'number' ? `${val.toFixed(1)}%` : String(val)),
      },
      legend: { top: 0, left: 0, textStyle: { color: '#57534E', fontSize: 11, fontFamily: 'IBM Plex Sans' } },
      grid: { left: 46, right: 16, top: 32, bottom: 24 },
      xAxis: {
        type: 'category',
        data: wDates,
        axisLine: { lineStyle: { color: '#C9C4B8' } },
        axisLabel: { color: '#78716C', fontSize: 10, fontFamily: 'IBM Plex Mono' },
      },
      yAxis: {
        type: 'value',
        max: 100,
        splitLine: { lineStyle: { color: '#ECE9E2', type: 'dashed' } },
        axisLabel: {
          color: '#78716C',
          fontSize: 10,
          fontFamily: 'IBM Plex Mono',
          formatter: (v: number) => `${v}%`,
        },
      },
      series: pod_details.sleeves.map((sid) => ({
        name: SLEEVE_LABELS[sid] || sid,
        type: 'line',
        stack: 'alloc',
        showSymbol: false,
        lineStyle: { width: 0.8, color: SLEEVE_INK[sid] || '#57534E' },
        itemStyle: { color: SLEEVE_INK[sid] || '#57534E' },
        areaStyle: { opacity: 0.22 },
        data: pod_details.weight_history.map((r) => Number(r[sid] ?? 0)),
      })),
    };
  }, [pod_details]);

  return (
    <div className="space-y-5">
      {/* Editorial Title & Window Strip */}
      <div className="flex flex-wrap items-baseline justify-between gap-2 border-b border-[#DFDCD2] pb-3">
        <div>
          <div className="flex flex-wrap items-baseline gap-2.5">
            <h2 className="font-serif-display text-[22px] font-semibold text-[#141413]">
              {data.strategy.name}
            </h2>
            <span className="font-mono-num text-[11px] uppercase tracking-[0.06em] text-[#78716C]">
              {data.active_window}
            </span>
          </div>
          <p className="mt-1 max-w-3xl text-[12.5px] leading-relaxed text-[#57534E]">
            {data.strategy.description}
          </p>
        </div>
        <div className="font-mono-num text-[11px] text-[#78716C]">
          {summary.start_date} → {summary.end_date} ({summary.trading_days.toLocaleString()} sessions)
        </div>
      </div>

      {/* Unified Architectural Tearsheet KPI Ledger */}
      <div className="border border-[#DFDCD2] bg-[#E2DFD7]">
        <div className="grid grid-cols-2 gap-px lg:grid-cols-4">
          <MetricCell
            label="Net Sharpe Ratio"
            value={fmtNum(net.sharpe, 2)}
            sub={`Gross ${fmtNum(gross.sharpe, 2)} · SPY ${fmtNum(spy.sharpe, 2)}`}
            valueClass={toneClass(net.sharpe)}
          />
          <MetricCell
            label="Net CAGR (Spread)"
            value={fmtPct(net.cagr, 2, true)}
            sub={`Gross ${fmtPct(gross.cagr, 2, true)} · Drag -${fmtPct(cost_drag.total_cost_ann, 2)}/yr`}
            valueClass={toneClass(net.cagr)}
          />
          <MetricCell
            label="FF6 Alpha (Newey-West)"
            value={`${fmtPct(attribution_net.alpha_ann, 2, true)} ${attribution_net.alpha_sig}`.trim()}
            sub={`t-stat ${fmtNum(attribution_net.alpha_tstat, 2)} · p = ${fmtNum(attribution_net.alpha_pvalue, 3)}`}
            valueClass={toneClass(attribution_net.alpha_ann)}
          />
          <MetricCell
            label="Max Drawdown (Net)"
            value={fmtPct(net.max_drawdown, 2)}
            sub={`Gross ${fmtPct(gross.max_drawdown, 2)} · SPY ${fmtPct(spy.max_drawdown, 2)}`}
            valueClass="text-[#B42318]"
          />
          <MetricCell
            label="Realized SPY Beta"
            value={fmtNum(net.realized_beta_spy, 3, true)}
            sub={`Ann. Vol ${fmtPct(net.ann_vol, 2)} · IR ${fmtNum(attribution_net.information_ratio, 2)}`}
            valueClass={Math.abs(net.realized_beta_spy) < 0.12 ? 'text-[#0F6B4A]' : 'text-[#B45309]'}
          />
          <MetricCell
            label="Sortino / Calmar"
            value={`${fmtNum(net.sortino, 2)} / ${fmtNum(net.calmar, 2)}`}
            sub={`Hit rate ${fmtPct(net.hit_rate, 1)} · Gross ${fmtNum(net.avg_gross_exposure, 2)}x`}
          />
          <MetricCell
            label="Ann. 1-Way Turnover"
            value={`${fmtNum(net.ann_turnover, 1)}x`}
            sub={`Slip ${fmtBps(cost_drag.tx_cost_ann)}/yr · Borrow ${fmtBps(cost_drag.borrow_cost_ann)}/yr`}
            valueClass="text-[#B45309]"
          />
          <MetricCell
            label="95% Daily VaR (Hist / Param)"
            value={`${fmtPct(net.var_95_hist, 2)} / ${fmtPct(net.var_95_param, 2)}`}
            sub={`95% CVaR ${fmtPct(net.cvar_95_hist, 2)} · Net ${fmtPct(net.avg_net_exposure, 3, true)}`}
          />
        </div>
      </div>

      {/* Primary Equity Curve */}
      <section className="border border-[#DFDCD2] bg-[#FFFFFF] p-4">
        <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-[13px] font-semibold text-[#141413]">
              Cumulative Equity Curve — Gross vs. Net Spread{showSpy ? ' & SPY (Right Axis)' : ''}
            </h3>
            {cost_drag.circuit_breaker_days > 0 && (
              <p className="mt-0.5 font-mono-num text-[10.5px] text-[#B42318]">
                Shaded bands mark drawdown circuit-breaker de-risking ({cost_drag.circuit_breaker_days}d /{' '}
                {cost_drag.circuit_breaker_pct}% of sample)
              </p>
            )}
          </div>
          <div className="flex items-center gap-2">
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
            <div className="flex border border-[#D5D1C7] bg-[#FAF9F6] text-[11px]">
              <button
                type="button"
                onClick={() => setLogScale(false)}
                className={`px-2 py-0.5 ${!logScale ? 'bg-[#141413] font-medium text-white' : 'text-[#57534E]'}`}
              >
                Linear
              </button>
              <button
                type="button"
                onClick={() => setLogScale(true)}
                className={`border-l border-[#D5D1C7] px-2 py-0.5 ${
                  logScale ? 'bg-[#141413] font-medium text-white' : 'text-[#57534E]'
                }`}
              >
                Log
              </button>
            </div>
          </div>
        </div>
        <EChartBox option={equityOption} height={315} />
      </section>

      {/* Underwater Drawdown */}
      <section className="border border-[#DFDCD2] bg-[#FFFFFF] p-4">
        <div className="mb-2 flex items-baseline justify-between gap-2">
          <h3 className="text-[13px] font-semibold text-[#141413]">Underwater Drawdown (Peak-to-Trough)</h3>
          <span className="font-mono-num text-[11px] text-[#78716C]">
            Net Max DD {fmtPct(net.max_drawdown, 2)} vs. SPY {fmtPct(spy.max_drawdown, 2)}
          </span>
        </div>
        <EChartBox option={drawdownOption} height={200} />
      </section>

      {/* Dual Rolling Diagnostics */}
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
        <section className="border border-[#DFDCD2] bg-[#FFFFFF] p-4">
          <h3 className="mb-2 text-[13px] font-semibold text-[#141413]">Rolling 252-Day Sharpe Ratio</h3>
          <EChartBox option={rollingSharpeOption} height={215} />
        </section>
        <section className="border border-[#DFDCD2] bg-[#FFFFFF] p-4">
          <h3 className="mb-2 text-[13px] font-semibold text-[#141413]">
            Rolling 126-Day Realized SPY Beta vs. Ex-Ante Book Beta
          </h3>
          <EChartBox option={rollingBetaOption} height={215} />
        </section>
      </div>

      {/* Dynamic Inverse-Vol Pod Allocation (shown for Pod Blend) */}
      {podWeightOption && (
        <section className="border border-[#DFDCD2] bg-[#FFFFFF] p-4">
          <div className="mb-2 flex flex-wrap items-baseline justify-between gap-2">
            <h3 className="text-[13px] font-semibold text-[#141413]">
              Causal Inverse-Volatility Pod Allocation (%)
            </h3>
            <span className="font-mono-num text-[11px] text-[#78716C]">
              Trailing 63d net vol (t-1 shifted), bounded [10%, 45%] per sleeve
            </span>
          </div>
          <EChartBox option={podWeightOption} height={195} />
        </section>
      )}

      {/* Execution Friction & Constraint Compliance Ledger */}
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        <section className="border border-[#DFDCD2] bg-[#FFFFFF] p-4">
          <h3 className="mb-2.5 text-[12px] font-semibold uppercase tracking-[0.06em] text-[#57534E]">
            Execution Friction &amp; Short Borrow Schedule
          </h3>
          <dl className="grid grid-cols-3 divide-x divide-[#ECE9E2] border-y border-[#ECE9E2] py-2 font-mono-num">
            <div className="pr-3">
              <dt className="text-[10px] uppercase text-[#827C73]">Slippage + Comm</dt>
              <dd className="mt-0.5 text-[13px] font-semibold text-[#B45309]">
                {fmtPct(cost_drag.tx_cost_ann, 2)}/yr
              </dd>
            </div>
            <div className="px-3">
              <dt className="text-[10px] uppercase text-[#827C73]">Short Borrow</dt>
              <dd className="mt-0.5 text-[13px] font-semibold text-[#B45309]">
                {fmtPct(cost_drag.borrow_cost_ann, 2)}/yr
              </dd>
            </div>
            <div className="pl-3">
              <dt className="text-[10px] uppercase text-[#827C73]">Total Drag</dt>
              <dd className="mt-0.5 text-[13px] font-semibold text-[#B42318]">
                {fmtPct(cost_drag.total_cost_ann, 2)}/yr
              </dd>
            </div>
          </dl>
          <p className="mt-2.5 font-mono-num text-[11px] text-[#57534E]">
            Short book tier mix: GC <strong className="text-[#141413]">{cost_drag.borrow_tiers.gc_pct}%</strong> · Warm{' '}
            <strong className="text-[#141413]">{cost_drag.borrow_tiers.warm_pct}%</strong> · HTB{' '}
            <strong className="text-[#B42318]">{cost_drag.borrow_tiers.htb_pct}%</strong>
          </p>
        </section>

        <section className="border border-[#DFDCD2] bg-[#FFFFFF] p-4">
          <h3 className="mb-2.5 text-[12px] font-semibold uppercase tracking-[0.06em] text-[#57534E]">
            Book Exposure &amp; Constraint Compliance
          </h3>
          <dl className="grid grid-cols-3 divide-x divide-[#ECE9E2] border-y border-[#ECE9E2] py-2 font-mono-num">
            <div className="pr-3">
              <dt className="text-[10px] uppercase text-[#827C73]">Avg Gross / Net</dt>
              <dd className="mt-0.5 text-[13px] font-semibold text-[#141413]">
                {fmtNum(net.avg_gross_exposure, 2)}x / {fmtPct(net.avg_net_exposure, 2, true)}
              </dd>
            </div>
            <div
              className="px-3"
              title="Single-name cap binds strictly on rebalance execution dates; weights drift between rebalances."
            >
              <dt className="text-[10px] uppercase text-[#827C73]">Max Wt (Rebal / Drift)</dt>
              <dd className="mt-0.5 text-[13px] font-semibold text-[#141413]">
                {fmtPct(net.max_rebalance_weight ?? net.max_single_weight, 2)} / {fmtPct(net.max_single_weight, 2)}
              </dd>
            </div>
            <div className="pl-3">
              <dt className="text-[10px] uppercase text-[#827C73]">CB Active Days</dt>
              <dd className="mt-0.5 text-[13px] font-semibold text-[#141413]">
                {cost_drag.circuit_breaker_days}d ({cost_drag.circuit_breaker_pct}%)
              </dd>
            </div>
          </dl>
          <p className="mt-2.5 text-[11px] leading-relaxed text-[#57534E]">
            Single-name caps bind on rebalance dates (positions drift inter-rebalance). Dollar-neutral spreads (∑w = 0)
            are self-financing excess returns over cash; RF is not double-subtracted.
          </p>
        </section>
      </div>
    </div>
  );
}
