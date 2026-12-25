import { useMemo } from 'react';
import type * as echarts from 'echarts';
import { AlertCircle, CheckCircle2, Database, Info } from 'lucide-react';
import type { DataIntegrityResponse } from '../types';
import { EChartBox } from './EChartBox';

interface DataIntegrityTabProps {
  integrity: DataIntegrityResponse | null;
}

export function DataIntegrityTab({ integrity }: DataIntegrityTabProps) {
  const coverageOption = useMemo<echarts.EChartsCoreOption>(() => {
    if (!integrity) return {};
    const dates = integrity.coverage_series.map((d) => d.date);
    return {
      backgroundColor: 'transparent',
      tooltip: {
        trigger: 'axis',
        backgroundColor: '#0f172a',
        borderColor: '#334155',
        textStyle: { color: '#e2e8f0', fontSize: 11, fontFamily: 'JetBrains Mono' },
      },
      legend: {
        top: 0,
        left: 'center',
        itemWidth: 14,
        itemGap: 14,
        textStyle: { color: '#94a3b8', fontSize: 10 },
      },
      grid: { left: 48, right: 20, top: 44, bottom: 26 },
      xAxis: {
        type: 'category',
        data: dates,
        axisLine: { lineStyle: { color: '#1e293b' } },
        axisLabel: { color: '#64748b', fontSize: 10, fontFamily: 'JetBrains Mono' },
      },
      yAxis: {
        type: 'value',
        max: 520,
        splitLine: { lineStyle: { color: '#162032' } },
        axisLabel: { color: '#64748b', fontSize: 10, fontFamily: 'JetBrains Mono' },
      },
      series: [
        {
          name: 'S&P 500 PIT',
          type: 'line',
          data: integrity.coverage_series.map((d) => d.constituents),
          showSymbol: false,
          lineStyle: { width: 1.4, type: 'dashed', color: '#94a3b8' },
          itemStyle: { color: '#94a3b8' },
        },
        {
          name: 'Price Covered',
          type: 'line',
          data: integrity.coverage_series.map((d) => d.price_covered),
          showSymbol: false,
          lineStyle: { width: 2.0, color: '#10b981' },
          itemStyle: { color: '#10b981' },
          areaStyle: { color: 'rgba(16, 185, 129, 0.12)' },
        },
        {
          name: 'SEC PIT Covered',
          type: 'line',
          data: integrity.coverage_series.map((d) => d.fundamental_covered),
          showSymbol: false,
          lineStyle: { width: 1.8, color: '#38bdf8' },
          itemStyle: { color: '#38bdf8' },
        },
      ],
    };
  }, [integrity]);

  const lagOption = useMemo<echarts.EChartsCoreOption>(() => {
    if (!integrity) return {};
    return {
      backgroundColor: 'transparent',
      tooltip: {
        trigger: 'axis',
        axisPointer: { type: 'shadow' },
        backgroundColor: '#0f172a',
        borderColor: '#334155',
        textStyle: { color: '#e2e8f0', fontSize: 11, fontFamily: 'JetBrains Mono' },
      },
      grid: { left: 48, right: 18, top: 20, bottom: 28 },
      xAxis: {
        type: 'category',
        data: integrity.filing_lag_histogram.map((b) => b.bucket),
        axisLine: { lineStyle: { color: '#1e293b' } },
        axisLabel: { color: '#94a3b8', fontSize: 10, fontFamily: 'JetBrains Mono' },
      },
      yAxis: {
        type: 'value',
        splitLine: { lineStyle: { color: '#162032' } },
        axisLabel: { color: '#64748b', fontSize: 10, fontFamily: 'JetBrains Mono' },
      },
      series: [
        {
          name: 'SEC Filings',
          type: 'bar',
          data: integrity.filing_lag_histogram.map((b) => b.count),
          itemStyle: { color: '#38bdf8', borderRadius: [3, 3, 0, 0] },
        },
      ],
    };
  }, [integrity]);

  if (!integrity) {
    return (
      <div className="flex h-64 items-center justify-center rounded-lg border border-slate-800 bg-[#0d131d] font-mono-num text-xs text-slate-400">
        Loading Data Integrity Audit...
      </div>
    );
  }

  const u = integrity.universe_stats;

  return (
    <div className="space-y-4">
      <div className="rounded-lg border border-slate-800/80 bg-[#0d131d] px-4 py-3">
        <div className="flex items-center gap-2">
          <Database className="h-4 w-4 text-emerald-400" />
          <h2 className="text-sm font-semibold text-white">
            Data Integrity, Point-in-Time Alignment & Survivorship Bias Disclosure
          </h2>
        </div>
        <p className="mt-0.5 text-xs text-slate-400">
          Candid audit of local DuckDB + Parquet data store ({integrity.date_range.start} → {integrity.date_range.end},{' '}
          {integrity.date_range.trading_days} NYSE sessions; Kenneth French factors {integrity.factor_range.start} →{' '}
          {integrity.factor_range.end}).
        </p>
      </div>

      {/* Audit KPI Cards */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
        <div className="rounded-lg border border-slate-800 bg-[#0d131d] p-3">
          <div className="text-[10px] uppercase tracking-wider text-slate-400">Historical S&amp;P Tickers</div>
          <div className="mt-1 font-mono-num text-xl font-bold text-white">{u.total_historical_constituents}</div>
          <div className="mt-0.5 font-mono-num text-[11px] text-emerald-400">
            {u.tickers_with_price_history} with prices
          </div>
        </div>
        <div className="rounded-lg border border-slate-800 bg-[#0d131d] p-3">
          <div className="text-[10px] uppercase tracking-wider text-slate-400">Delisted Price Gaps</div>
          <div className="mt-1 font-mono-num text-xl font-bold text-amber-300">{u.delisted_price_gaps}</div>
          <div className="mt-0.5 font-mono-num text-[11px] text-slate-500">Explicitly audited below</div>
        </div>
        <div className="rounded-lg border border-slate-800 bg-[#0d131d] p-3">
          <div className="text-[10px] uppercase tracking-wider text-slate-400">Universe Coverage</div>
          <div className="mt-1 font-mono-num text-xl font-bold text-emerald-400">{u.mean_coverage_pct.toFixed(1)}%</div>
          <div className="mt-0.5 font-mono-num text-[11px] text-slate-400">
            {u.start_coverage_pct.toFixed(1)}% → {u.end_coverage_pct.toFixed(1)}%
          </div>
        </div>
        <div className="rounded-lg border border-slate-800 bg-[#0d131d] p-3">
          <div className="text-[10px] uppercase tracking-wider text-slate-400">SEC EDGAR PIT Filings</div>
          <div className="mt-1 font-mono-num text-xl font-bold text-sky-300">
            {u.total_sec_pit_filings.toLocaleString()}
          </div>
          <div className="mt-0.5 font-mono-num text-[11px] text-slate-400">
            Across {u.tickers_with_sec_fundamentals} CIKs
          </div>
        </div>
        <div className="rounded-lg border border-slate-800 bg-[#0d131d] p-3">
          <div className="text-[10px] uppercase tracking-wider text-slate-400">SEC Filing Lag</div>
          <div className="mt-1 font-mono-num text-xl font-bold text-white">{u.median_sec_filing_lag_days}d</div>
          <div className="mt-0.5 font-mono-num text-[11px] text-slate-400">
            90th pct: {u.p90_sec_filing_lag_days}d (filed − end)
          </div>
        </div>
      </div>

      {/* Coverage & Filing Lag Charts */}
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
        <div className="rounded-lg border border-slate-800/90 bg-[#0d131d] p-4">
          <h3 className="mb-1 text-xs font-semibold uppercase tracking-wider text-slate-200">
            Daily Point-in-Time S&amp;P 500 Universe Coverage Over Time
          </h3>
          <EChartBox option={coverageOption} height={250} />
        </div>
        <div className="rounded-lg border border-slate-800/90 bg-[#0d131d] p-4">
          <h3 className="mb-1 text-xs font-semibold uppercase tracking-wider text-slate-200">
            SEC EDGAR Reporting Lag Distribution (filed_date − end_date)
          </h3>
          <EChartBox option={lagOption} height={250} />
        </div>
      </div>

      {/* Explicit Institutional Methodology Disclosures */}
      <div className="rounded-lg border border-slate-800/90 bg-[#0d131d] p-4">
        <h3 className="mb-3 text-xs font-semibold uppercase tracking-wider text-slate-200">
          Methodology Disclosures &amp; Bias Audit
        </h3>
        <div className="space-y-2.5">
          {integrity.methodology_disclosures.map((d) => {
            const Icon = d.severity === 'mitigated' ? CheckCircle2 : d.severity === 'caveat' ? AlertCircle : Info;
            const style =
              d.severity === 'mitigated'
                ? 'border-emerald-500/25 bg-emerald-950/15 text-emerald-300'
                : d.severity === 'caveat'
                  ? 'border-amber-500/30 bg-amber-950/15 text-amber-300'
                  : 'border-sky-500/25 bg-sky-950/15 text-sky-300';
            return (
              <div key={d.title} className={`rounded-md border p-3 ${style}`}>
                <div className="flex items-center gap-2 text-xs font-semibold">
                  <Icon className="h-4 w-4 shrink-0" />
                  <span>{d.title}</span>
                </div>
                <p className="mt-1 pl-6 text-xs leading-relaxed text-slate-300">{d.detail}</p>
              </div>
            );
          })}
        </div>
      </div>

      {/* Sample of Missing / Delisted Constituents */}
      <div className="rounded-lg border border-slate-800/90 bg-[#0d131d] p-4">
        <h3 className="mb-2 text-xs font-semibold uppercase tracking-wider text-slate-200">
          Audited Delisted / Acquired Constituent Gaps (Sample of {u.delisted_price_gaps} Missing Yahoo Series)
        </h3>
        <div className="flex flex-wrap gap-1.5">
          {integrity.delisted_gaps_sample.map((g) => (
            <span
              key={g.ticker}
              title={g.company_name}
              className="rounded border border-slate-800 bg-[#090d14] px-2 py-1 font-mono-num text-[11px] text-slate-300"
            >
              <strong className="text-amber-300">{g.ticker}</strong>{' '}
              <span className="text-slate-500">{g.company_name.slice(0, 22)}</span>
            </span>
          ))}
        </div>
      </div>
    </div>
  );
}
