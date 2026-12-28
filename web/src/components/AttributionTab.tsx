import { useMemo, useState } from 'react';
import type * as echarts from 'echarts';
import type { BacktestResponse } from '../types';
import { EDITORIAL_TOOLTIP, fmtNum, fmtPct, toneClass } from '../api';
import { EChartBox } from './EChartBox';

interface AttributionTabProps {
  data: BacktestResponse;
}

const SHORT_FACTOR: Record<string, string> = {
  mkt_rf: 'Mkt-RF',
  smb: 'SMB',
  hml: 'HML',
  rmw: 'RMW',
  cma: 'CMA',
  mom: 'Mom',
};

export function AttributionTab({ data }: AttributionTabProps) {
  const [viewMode, setViewMode] = useState<'net' | 'gross'>('net');
  const attr = viewMode === 'net' ? data.summary.attribution_net : data.summary.attribution_gross;
  const altAttr = viewMode === 'net' ? data.summary.attribution_gross : data.summary.attribution_net;

  const betaChartOption = useMemo<echarts.EChartsCoreOption>(() => {
    const labels = attr.factors.map((f) => SHORT_FACTOR[f.factor] || f.factor);
    const values = attr.factors.map((f) => ({
      value: Number(f.beta.toFixed(4)),
      itemStyle: {
        color:
          f.sig !== ''
            ? f.beta >= 0
              ? '#0F6B4A'
              : '#B42318'
            : f.beta >= 0
              ? 'rgba(15, 107, 74, 0.25)'
              : 'rgba(180, 35, 24, 0.25)',
        borderColor: f.beta >= 0 ? '#0F6B4A' : '#B42318',
        borderWidth: 1,
      },
    }));

    return {
      backgroundColor: 'transparent',
      tooltip: {
        ...EDITORIAL_TOOLTIP,
        trigger: 'axis',
        axisPointer: { type: 'shadow' },
        formatter: (params: unknown) => {
          const arr = Array.isArray(params) ? params : [params];
          const idx = (arr[0] as { dataIndex?: number })?.dataIndex ?? 0;
          const row = attr.factors[idx];
          if (!row) return '';
          return `${row.label}<br/>Beta: ${row.beta >= 0 ? '+' : ''}${row.beta.toFixed(3)} ${row.sig}<br/>NW t-stat: ${row.t_stat.toFixed(2)} (p = ${row.p_value.toFixed(4)})`;
        },
      },
      grid: { left: 48, right: 16, top: 28, bottom: 28 },
      xAxis: {
        type: 'category',
        data: labels,
        axisLine: { lineStyle: { color: '#C9C4B8' } },
        axisLabel: { color: '#141413', fontSize: 11, fontFamily: 'IBM Plex Mono', interval: 0 },
      },
      yAxis: {
        type: 'value',
        splitLine: { lineStyle: { color: '#ECE9E2', type: 'dashed' } },
        axisLabel: { color: '#78716C', fontSize: 10, fontFamily: 'IBM Plex Mono' },
      },
      series: [
        {
          name: 'Factor Beta (OLS)',
          type: 'bar',
          barMaxWidth: 40,
          data: values,
          label: {
            show: true,
            position: 'top',
            color: '#141413',
            fontFamily: 'IBM Plex Mono',
            fontSize: 10,
            formatter: (p: { dataIndex: number }) => {
              const row = attr.factors[p.dataIndex];
              return `${row.beta >= 0 ? '+' : ''}${row.beta.toFixed(2)}${row.sig}`;
            },
          },
          markLine: {
            silent: true,
            symbol: ['none', 'none'],
            label: { show: false },
            lineStyle: { color: '#A8A29E', width: 1 },
            data: [{ yAxis: 0 }],
          },
        },
      ],
    };
  }, [attr]);

  const contribOption = useMemo<echarts.EChartsCoreOption>(() => {
    const items = [
      {
        name: `Idiosyncratic Alpha ${attr.alpha_sig}`.trim(),
        val: attr.alpha_ann * 100,
        color: attr.alpha_ann >= 0 ? '#0F6B4A' : '#B42318',
      },
      ...attr.factors.map((f) => ({
        name: f.label,
        val: f.ann_return_contrib * 100,
        color: f.ann_return_contrib >= 0 ? '#1B365D' : '#B45309',
      })),
    ];

    return {
      backgroundColor: 'transparent',
      tooltip: {
        ...EDITORIAL_TOOLTIP,
        trigger: 'axis',
        axisPointer: { type: 'shadow' },
        valueFormatter: (val: unknown) => (typeof val === 'number' ? `${val.toFixed(2)}%/yr` : String(val)),
      },
      grid: { left: 136, right: 26, top: 12, bottom: 26 },
      xAxis: {
        type: 'value',
        splitNumber: 4,
        splitLine: { lineStyle: { color: '#ECE9E2', type: 'dashed' } },
        axisLabel: {
          color: '#78716C',
          fontSize: 10,
          fontFamily: 'IBM Plex Mono',
          formatter: (v: number) => `${v.toFixed(2)}%`,
        },
      },
      yAxis: {
        type: 'category',
        inverse: true,
        data: items.map((i) => i.name),
        axisLine: { lineStyle: { color: '#C9C4B8' } },
        axisLabel: { color: '#141413', fontSize: 11, fontFamily: 'IBM Plex Sans' },
      },
      series: [
        {
          name: 'Ann. Return Contribution',
          type: 'bar',
          barMaxWidth: 20,
          data: items.map((i) => ({
            value: Number(i.val.toFixed(3)),
            itemStyle: { color: i.color },
          })),
        },
      ],
    };
  }, [attr]);

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-baseline justify-between gap-3 border-b border-[#DFDCD2] pb-3">
        <div>
          <h2 className="font-serif-display text-[22px] font-semibold text-[#141413]">
            Fama-French 5-Factor + Momentum Attribution
          </h2>
          <p className="mt-1 font-mono-num text-[11px] text-[#78716C]">
            OLS with Newey-West HAC standard errors (L = {attr.hac_maxlags ?? 5}) · Kenneth French daily overlap{' '}
            {attr.start_date} to {attr.end_date} ({attr.n_obs.toLocaleString()} obs) · * p&lt;0.10, ** p&lt;0.05, ***
            p&lt;0.01
          </p>
        </div>

        <div className="flex border border-[#D5D1C7] bg-[#FFFFFF] text-[11.5px]">
          <button
            type="button"
            onClick={() => setViewMode('net')}
            className={`px-3 py-1 font-medium transition-colors ${
              viewMode === 'net' ? 'bg-[#141413] text-[#F7F6F2]' : 'text-[#57534E] hover:bg-[#F7F6F2]'
            }`}
          >
            Net Returns
          </button>
          <button
            type="button"
            onClick={() => setViewMode('gross')}
            className={`border-l border-[#D5D1C7] px-3 py-1 font-medium transition-colors ${
              viewMode === 'gross' ? 'bg-[#141413] text-[#F7F6F2]' : 'text-[#57534E] hover:bg-[#F7F6F2]'
            }`}
          >
            Gross Returns
          </button>
        </div>
      </div>

      {/* Regression Summary Ledger */}
      <div className="grid grid-cols-2 gap-px border border-[#DFDCD2] bg-[#E2DFD7] lg:grid-cols-5">
        <div className="bg-[#FFFFFF] px-4 py-3">
          <div className="text-[10.5px] font-medium uppercase tracking-[0.06em] text-[#78716C]">Annualized Alpha</div>
          <div className={`mt-1 font-mono-num text-[19px] font-semibold ${toneClass(attr.alpha_ann)}`}>
            {fmtPct(attr.alpha_ann, 2, true)} {attr.alpha_sig}
          </div>
          <div className="mt-0.5 font-mono-num text-[10.5px] text-[#78716C]">
            {viewMode === 'net' ? 'Gross' : 'Net'} {fmtPct(altAttr.alpha_ann, 2, true)} {altAttr.alpha_sig}
          </div>
        </div>
        <div className="bg-[#FFFFFF] px-4 py-3">
          <div className="text-[10.5px] font-medium uppercase tracking-[0.06em] text-[#78716C]">Newey-West t-Stat</div>
          <div className={`mt-1 font-mono-num text-[19px] font-semibold ${toneClass(attr.alpha_tstat)}`}>
            {fmtNum(attr.alpha_tstat, 2, true)}
          </div>
          <div className="mt-0.5 font-mono-num text-[10.5px] text-[#78716C]">p = {fmtNum(attr.alpha_pvalue, 4)}</div>
        </div>
        <div className="bg-[#FFFFFF] px-4 py-3">
          <div className="text-[10.5px] font-medium uppercase tracking-[0.06em] text-[#78716C]">Information Ratio</div>
          <div className={`mt-1 font-mono-num text-[19px] font-semibold ${toneClass(attr.information_ratio)}`}>
            {fmtNum(attr.information_ratio, 2)}
          </div>
          <div className="mt-0.5 font-mono-num text-[10.5px] text-[#78716C]">
            Idio Vol {fmtPct(attr.residual_vol_ann, 2)}
          </div>
        </div>
        <div className="bg-[#FFFFFF] px-4 py-3">
          <div className="text-[10.5px] font-medium uppercase tracking-[0.06em] text-[#78716C]">Factor R²</div>
          <div className="mt-1 font-mono-num text-[19px] font-semibold text-[#1B365D]">{fmtPct(attr.r_squared, 1)}</div>
          <div className="mt-0.5 font-mono-num text-[10.5px] text-[#78716C]">
            Adj R² {fmtPct(attr.adj_r_squared, 1)}
          </div>
        </div>
        <div className="col-span-2 bg-[#FFFFFF] px-4 py-3 lg:col-span-1">
          <div className="text-[10.5px] font-medium uppercase tracking-[0.06em] text-[#78716C]">Return Split</div>
          <div className="mt-1 font-mono-num text-[13px] font-semibold text-[#141413]">
            α{' '}
            <span className={toneClass(attr.return_decomposition.alpha_ann)}>
              {fmtPct(attr.return_decomposition.alpha_ann, 2, true)}
            </span>
          </div>
          <div className="mt-0.5 font-mono-num text-[11px] text-[#57534E]">
            Factors {fmtPct(attr.return_decomposition.factor_driven_ann, 2, true)}
          </div>
        </div>
      </div>

      {/* Charts */}
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
        <section className="border border-[#DFDCD2] bg-[#FFFFFF] p-4">
          <h3 className="mb-1.5 text-[13px] font-semibold text-[#141413]">
            Factor Exposure Loadings (Solid = Significant at p &lt; 0.10)
          </h3>
          <EChartBox option={betaChartOption} height={265} />
        </section>
        <section className="border border-[#DFDCD2] bg-[#FFFFFF] p-4">
          <h3 className="mb-1.5 text-[13px] font-semibold text-[#141413]">
            Annualized Return Attribution (Alpha vs. Factor Premia)
          </h3>
          <EChartBox option={contribOption} height={265} />
        </section>
      </div>

      {/* Booktabs-Style Regression Table */}
      <div className="overflow-x-auto border border-[#DFDCD2] bg-[#FFFFFF]">
        <table className="w-full text-left font-mono-num text-[12px]">
          <thead>
            <tr className="border-b-[1.5px] border-[#141413] bg-[#FAF9F6] text-[10.5px] uppercase tracking-[0.06em] text-[#57534E]">
              <th className="px-4 py-2.5 font-sans font-semibold">Factor / Regression Term</th>
              <th className="px-3 py-2.5 text-right font-semibold">Estimate (Net)</th>
              <th className="px-3 py-2.5 text-right font-semibold">NW Std Err</th>
              <th className="px-3 py-2.5 text-right font-semibold">t-Stat</th>
              <th className="px-3 py-2.5 text-right font-semibold">p-Value</th>
              <th className="px-3 py-2.5 text-center font-semibold">Sig</th>
              <th className="px-3 py-2.5 text-right font-semibold">Ann. Contrib</th>
              <th className="px-4 py-2.5 text-right font-semibold">Gross Estimate</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[#ECE9E2]">
            <tr className="bg-[#F7F6F2] font-semibold">
              <td className="px-4 py-2.5 font-sans text-[#141413]">Annualized Alpha (Intercept × 252)</td>
              <td className={`px-3 py-2.5 text-right ${toneClass(data.summary.attribution_net.alpha_ann)}`}>
                {fmtPct(data.summary.attribution_net.alpha_ann, 2, true)}
              </td>
              <td className="px-3 py-2.5 text-right text-[#57534E]">
                {fmtPct(data.summary.attribution_net.alpha_se_ann, 2)}
              </td>
              <td className={`px-3 py-2.5 text-right ${toneClass(data.summary.attribution_net.alpha_tstat)}`}>
                {fmtNum(data.summary.attribution_net.alpha_tstat, 2, true)}
              </td>
              <td className="px-3 py-2.5 text-right text-[#57534E]">
                {fmtNum(data.summary.attribution_net.alpha_pvalue, 4)}
              </td>
              <td className="px-3 py-2.5 text-center text-[#1B365D]">
                {data.summary.attribution_net.alpha_sig || '—'}
              </td>
              <td className={`px-3 py-2.5 text-right ${toneClass(data.summary.attribution_net.alpha_ann)}`}>
                {fmtPct(data.summary.attribution_net.alpha_ann, 2, true)}
              </td>
              <td className="px-4 py-2.5 text-right text-[#B45309]">
                {fmtPct(data.summary.attribution_gross.alpha_ann, 2, true)}{' '}
                {data.summary.attribution_gross.alpha_sig}
              </td>
            </tr>
            {data.summary.attribution_net.factors.map((f, idx) => {
              const gf = data.summary.attribution_gross.factors[idx];
              return (
                <tr key={f.factor} className="hover:bg-[#FAF9F6]">
                  <td className="px-4 py-2 font-sans text-[#141413]">{f.label}</td>
                  <td className={`px-3 py-2 text-right ${toneClass(f.beta)}`}>{fmtNum(f.beta, 3, true)}</td>
                  <td className="px-3 py-2 text-right text-[#78716C]">{fmtNum(f.std_err, 3)}</td>
                  <td className="px-3 py-2 text-right text-[#141413]">{fmtNum(f.t_stat, 2, true)}</td>
                  <td className="px-3 py-2 text-right text-[#78716C]">{fmtNum(f.p_value, 4)}</td>
                  <td className="px-3 py-2 text-center font-semibold text-[#B45309]">{f.sig || '—'}</td>
                  <td className={`px-3 py-2 text-right ${toneClass(f.ann_return_contrib)}`}>
                    {fmtPct(f.ann_return_contrib, 2, true)}
                  </td>
                  <td className="px-4 py-2 text-right text-[#57534E]">
                    {gf ? `${fmtNum(gf.beta, 3, true)} ${gf.sig}`.trim() : '—'}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}
