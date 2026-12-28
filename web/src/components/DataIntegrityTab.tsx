import { useMemo } from 'react';
import type * as echarts from 'echarts';
import type { DataIntegrityResponse } from '../types';
import { EDITORIAL_TOOLTIP } from '../api';
import { EChartBox } from './EChartBox';

interface DataIntegrityTabProps {
  integrity: DataIntegrityResponse | null;
}

const SEVERITY_LABEL: Record<'mitigated' | 'caveat' | 'info', { text: string; cls: string }> = {
  mitigated: { text: 'Mitigated', cls: 'border-[#0F6B4A]/30 bg-[#E6F4EE] text-[#0B4F36]' },
  caveat: { text: 'Caveat', cls: 'border-[#B45309]/30 bg-[#FEF3C7]/60 text-[#92400E]' },
  info: { text: 'Convention', cls: 'border-[#1B365D]/30 bg-[#EBF0F7] text-[#1B365D]' },
};

export function DataIntegrityTab({ integrity }: DataIntegrityTabProps) {
  const coverageOption = useMemo<echarts.EChartsCoreOption>(() => {
    if (!integrity) return {};
    const dates = integrity.coverage_series.map((d) => d.date);
    return {
      backgroundColor: 'transparent',
      tooltip: { ...EDITORIAL_TOOLTIP, trigger: 'axis' },
      legend: {
        top: 0,
        left: 0,
        itemWidth: 14,
        itemGap: 14,
        textStyle: { color: '#57534E', fontSize: 11, fontFamily: 'IBM Plex Sans' },
      },
      grid: { left: 46, right: 16, top: 38, bottom: 26 },
      xAxis: {
        type: 'category',
        data: dates,
        axisLine: { lineStyle: { color: '#C9C4B8' } },
        axisLabel: { color: '#78716C', fontSize: 10, fontFamily: 'IBM Plex Mono' },
      },
      yAxis: {
        type: 'value',
        max: 520,
        splitLine: { lineStyle: { color: '#ECE9E2', type: 'dashed' } },
        axisLabel: { color: '#78716C', fontSize: 10, fontFamily: 'IBM Plex Mono' },
      },
      series: [
        {
          name: 'S&P 500 PIT',
          type: 'line',
          data: integrity.coverage_series.map((d) => d.constituents),
          showSymbol: false,
          lineStyle: { width: 1.3, type: 'dashed', color: '#827C73' },
          itemStyle: { color: '#827C73' },
        },
        {
          name: 'Price Covered',
          type: 'line',
          data: integrity.coverage_series.map((d) => d.price_covered),
          showSymbol: false,
          lineStyle: { width: 2.0, color: '#0F6B4A' },
          itemStyle: { color: '#0F6B4A' },
          areaStyle: { color: 'rgba(15, 107, 74, 0.08)' },
        },
        {
          name: 'SEC PIT Covered',
          type: 'line',
          data: integrity.coverage_series.map((d) => d.fundamental_covered),
          showSymbol: false,
          lineStyle: { width: 1.7, color: '#1B365D' },
          itemStyle: { color: '#1B365D' },
        },
      ],
    };
  }, [integrity]);

  const lagOption = useMemo<echarts.EChartsCoreOption>(() => {
    if (!integrity) return {};
    return {
      backgroundColor: 'transparent',
      tooltip: {
        ...EDITORIAL_TOOLTIP,
        trigger: 'axis',
        axisPointer: { type: 'shadow' },
      },
      grid: { left: 50, right: 16, top: 18, bottom: 26 },
      xAxis: {
        type: 'category',
        data: integrity.filing_lag_histogram.map((b) => b.bucket),
        axisLine: { lineStyle: { color: '#C9C4B8' } },
        axisLabel: { color: '#57534E', fontSize: 10, fontFamily: 'IBM Plex Mono' },
      },
      yAxis: {
        type: 'value',
        splitLine: { lineStyle: { color: '#ECE9E2', type: 'dashed' } },
        axisLabel: { color: '#78716C', fontSize: 10, fontFamily: 'IBM Plex Mono' },
      },
      series: [
        {
          name: 'SEC Filings',
          type: 'bar',
          barMaxWidth: 34,
          data: integrity.filing_lag_histogram.map((b) => b.count),
          itemStyle: { color: '#1B365D' },
        },
      ],
    };
  }, [integrity]);

  if (!integrity) {
    return (
      <div className="flex h-64 items-center justify-center border border-[#DFDCD2] bg-[#FFFFFF] font-mono-num text-[12px] text-[#78716C]">
        Loading data integrity audit…
      </div>
    );
  }

  const u = integrity.universe_stats;

  return (
    <div className="space-y-5">
      <div className="border-b border-[#DFDCD2] pb-3">
        <h2 className="font-serif-display text-[22px] font-semibold text-[#141413]">
          Data Integrity, Point-in-Time Alignment &amp; Survivorship Disclosure
        </h2>
        <p className="mt-1 font-mono-num text-[11px] text-[#78716C]">
          Local Parquet / DuckDB store · {integrity.date_range.start} to {integrity.date_range.end} (
          {integrity.date_range.trading_days.toLocaleString()} NYSE sessions) · Kenneth French factors{' '}
          {integrity.factor_range.start} to {integrity.factor_range.end}
        </p>
      </div>

      {/* Audit Summary Ledger */}
      <div className="grid grid-cols-2 gap-px border border-[#DFDCD2] bg-[#E2DFD7] lg:grid-cols-5">
        <div className="bg-[#FFFFFF] px-4 py-3">
          <div className="text-[10px] font-medium uppercase tracking-[0.06em] text-[#78716C]">Historical Constituents</div>
          <div className="mt-1 font-mono-num text-[19px] font-semibold text-[#141413]">
            {u.total_historical_constituents}
          </div>
          <div className="mt-0.5 font-mono-num text-[10.5px] text-[#0F6B4A]">
            {u.tickers_with_price_history} with price history
          </div>
        </div>
        <div className="bg-[#FFFFFF] px-4 py-3">
          <div className="text-[10px] font-medium uppercase tracking-[0.06em] text-[#78716C]">Delisted Price Gaps</div>
          <div className="mt-1 font-mono-num text-[19px] font-semibold text-[#B45309]">{u.delisted_price_gaps}</div>
          <div className="mt-0.5 font-mono-num text-[10.5px] text-[#78716C]">Audited below</div>
        </div>
        <div className="bg-[#FFFFFF] px-4 py-3">
          <div className="text-[10px] font-medium uppercase tracking-[0.06em] text-[#78716C]">Mean Daily Coverage</div>
          <div className="mt-1 font-mono-num text-[19px] font-semibold text-[#0F6B4A]">
            {u.mean_coverage_pct.toFixed(1)}%
          </div>
          <div className="mt-0.5 font-mono-num text-[10.5px] text-[#78716C]">
            {u.start_coverage_pct.toFixed(1)}% → {u.end_coverage_pct.toFixed(1)}%
          </div>
        </div>
        <div className="bg-[#FFFFFF] px-4 py-3">
          <div className="text-[10px] font-medium uppercase tracking-[0.06em] text-[#78716C]">SEC EDGAR Filings</div>
          <div className="mt-1 font-mono-num text-[19px] font-semibold text-[#1B365D]">
            {u.total_sec_pit_filings.toLocaleString()}
          </div>
          <div className="mt-0.5 font-mono-num text-[10.5px] text-[#78716C]">
            Across {u.tickers_with_sec_fundamentals} CIKs
          </div>
        </div>
        <div className="bg-[#FFFFFF] px-4 py-3">
          <div className="text-[10px] font-medium uppercase tracking-[0.06em] text-[#78716C]">Median Filing Lag</div>
          <div className="mt-1 font-mono-num text-[19px] font-semibold text-[#141413]">
            {u.median_sec_filing_lag_days}d
          </div>
          <div className="mt-0.5 font-mono-num text-[10.5px] text-[#78716C]">
            90th pct {u.p90_sec_filing_lag_days}d (filed − end)
          </div>
        </div>
      </div>

      {/* Coverage & Filing Lag Charts */}
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
        <section className="border border-[#DFDCD2] bg-[#FFFFFF] p-4">
          <h3 className="mb-1.5 text-[13px] font-semibold text-[#141413]">
            Daily Point-in-Time S&amp;P 500 Universe Coverage
          </h3>
          <EChartBox option={coverageOption} height={240} />
        </section>
        <section className="border border-[#DFDCD2] bg-[#FFFFFF] p-4">
          <h3 className="mb-1.5 text-[13px] font-semibold text-[#141413]">
            SEC EDGAR Reporting Lag Distribution (filed_date − end_date)
          </h3>
          <EChartBox option={lagOption} height={240} />
        </section>
      </div>

      {/* Editorial Methodology & Bias Ledger */}
      <section className="border border-[#DFDCD2] bg-[#FFFFFF]">
        <div className="border-b border-[#DFDCD2] bg-[#FAF9F6] px-4 py-2.5 text-[12px] font-semibold uppercase tracking-[0.06em] text-[#57534E]">
          Methodology Disclosures &amp; Bias Audit
        </div>
        <div className="divide-y divide-[#ECE9E2]">
          {integrity.methodology_disclosures.map((d) => {
            const badge = SEVERITY_LABEL[d.severity];
            return (
              <div key={d.title} className="grid grid-cols-1 gap-2 px-4 py-3 md:grid-cols-12 md:items-start">
                <div className="md:col-span-4">
                  <span
                    className={`inline-block rounded-[2px] border px-1.5 py-0.5 font-mono-num text-[10px] font-medium uppercase ${badge.cls}`}
                  >
                    {badge.text}
                  </span>
                  <div className="mt-1 text-[12.5px] font-semibold text-[#141413]">{d.title}</div>
                </div>
                <p className="text-[12px] leading-relaxed text-[#57534E] md:col-span-8">{d.detail}</p>
              </div>
            );
          })}
        </div>
      </section>

      {/* Audited Delisted Gaps Sample */}
      <section className="border border-[#DFDCD2] bg-[#FFFFFF] p-4">
        <div className="mb-2.5 flex items-baseline justify-between gap-2">
          <h3 className="text-[12px] font-semibold uppercase tracking-[0.06em] text-[#57534E]">
            Audited Delisted / Acquired Constituent Gaps
          </h3>
          <span className="font-mono-num text-[11px] text-[#78716C]">
            Showing 40 of {u.delisted_price_gaps} former S&amp;P 500 symbols without Yahoo history (&lt;20 bars)
          </span>
        </div>
        <div className="grid grid-cols-2 gap-x-4 gap-y-1.5 font-mono-num text-[11px] sm:grid-cols-3 lg:grid-cols-5">
          {integrity.delisted_gaps_sample.map((g) => (
            <div
              key={g.ticker}
              title={g.company_name}
              className="truncate border-b border-[#F2EFE8] py-1 text-[#57534E]"
            >
              <strong className="mr-1.5 text-[#141413]">{g.ticker}</strong>
              <span className="font-sans text-[#78716C]">{g.company_name}</span>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}
