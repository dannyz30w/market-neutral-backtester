import { useMemo, useState } from 'react';
import type * as echarts from 'echarts';
import { BarChart3 } from 'lucide-react';
import type { BacktestResponse } from '../types';
import { fmtNum, fmtPct, toneClass } from '../api';
import { EChartBox } from './EChartBox';

interface AttributionTabProps {
  data: BacktestResponse;
}

export function AttributionTab({ data }: AttributionTabProps) {
  const [viewMode, setViewMode] = useState<'net' | 'gross'>('net');
  const attr = viewMode === 'net' ? data.summary.attribution_net : data.summary.attribution_gross;
  const altAttr = viewMode === 'net' ? data.summary.attribution_gross : data.summary.attribution_net;

  const SHORT_FACTOR: Record<string, string> = {
    mkt_rf: 'Mkt-RF',
    smb: 'SMB',
    hml: 'HML',
    rmw: 'RMW',
    cma: 'CMA',
    mom: 'Mom',
  };

  const betaChartOption = useMemo<echarts.EChartsCoreOption>(() => {
    const labels = attr.factors.map((f) => SHORT_FACTOR[f.factor] || f.factor);
    const values = attr.factors.map((f) => ({
      value: Number(f.beta.toFixed(4)),
      itemStyle: {
        color:
          f.sig !== ''
            ? f.beta >= 0
              ? '#10b981'
              : '#f43f5e'
            : f.beta >= 0
              ? 'rgba(16, 185, 129, 0.35)'
              : 'rgba(244, 63, 94, 0.35)',
        borderColor: f.beta >= 0 ? '#10b981' : '#f43f5e',
        borderWidth: 1,
      },
    }));

    return {
      backgroundColor: 'transparent',
      tooltip: {
        trigger: 'axis',
        axisPointer: { type: 'shadow' },
        backgroundColor: '#0f172a',
        borderColor: '#334155',
        textStyle: { color: '#e2e8f0', fontSize: 11, fontFamily: 'JetBrains Mono' },
        formatter: (params: unknown) => {
          const arr = Array.isArray(params) ? params : [params];
          const idx = (arr[0] as { dataIndex?: number })?.dataIndex ?? 0;
          const row = attr.factors[idx];
          if (!row) return '';
          return `${row.label}<br/>Beta: ${row.beta >= 0 ? '+' : ''}${row.beta.toFixed(3)} ${row.sig}<br/>NW t-stat: ${row.t_stat.toFixed(2)} (p=${row.p_value.toFixed(4)})`;
        },
      },
      grid: { left: 52, right: 20, top: 32, bottom: 32 },
      xAxis: {
        type: 'category',
        data: labels,
        axisLine: { lineStyle: { color: '#1e293b' } },
        axisLabel: { color: '#cbd5e1', fontSize: 11, fontFamily: 'JetBrains Mono', interval: 0 },
      },
      yAxis: {
        type: 'value',
        splitLine: { lineStyle: { color: '#162032' } },
        axisLabel: { color: '#64748b', fontSize: 10, fontFamily: 'JetBrains Mono' },
      },
      series: [
        {
          name: 'Factor Beta (OLS)',
          type: 'bar',
          barMaxWidth: 42,
          data: values,
          label: {
            show: true,
            position: 'top',
            color: '#e2e8f0',
            fontFamily: 'JetBrains Mono',
            fontSize: 10,
            formatter: (p: { dataIndex: number }) => {
              const row = attr.factors[p.dataIndex];
              return `${row.beta >= 0 ? '+' : ''}${row.beta.toFixed(2)}${row.sig}`;
            },
          },
          markLine: {
            silent: true,
            symbol: ['none', 'none'],
            lineStyle: { color: '#475569' },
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
        color: attr.alpha_ann >= 0 ? '#10b981' : '#f43f5e',
      },
      ...attr.factors.map((f) => ({
        name: f.label,
        val: f.ann_return_contrib * 100,
        color: f.ann_return_contrib >= 0 ? '#38bdf8' : '#f59e0b',
      })),
    ];

    return {
      backgroundColor: 'transparent',
      tooltip: {
        trigger: 'axis',
        axisPointer: { type: 'shadow' },
        backgroundColor: '#0f172a',
        borderColor: '#334155',
        textStyle: { color: '#e2e8f0', fontSize: 11, fontFamily: 'JetBrains Mono' },
        valueFormatter: (val: unknown) => (typeof val === 'number' ? `${val.toFixed(2)}%/yr` : String(val)),
      },
      grid: { left: 135, right: 32, top: 14, bottom: 26 },
      xAxis: {
        type: 'value',
        splitNumber: 4,
        splitLine: { lineStyle: { color: '#162032' } },
        axisLabel: {
          color: '#64748b',
          fontSize: 10,
          fontFamily: 'JetBrains Mono',
          formatter: (v: number) => `${v.toFixed(2)}%`,
        },
      },
      yAxis: {
        type: 'category',
        inverse: true,
        data: items.map((i) => i.name),
        axisLine: { lineStyle: { color: '#1e293b' } },
        axisLabel: { color: '#cbd5e1', fontSize: 11 },
      },
      series: [
        {
          name: 'Ann. Return Contribution',
          type: 'bar',
          barMaxWidth: 22,
          data: items.map((i) => ({
            value: Number(i.val.toFixed(3)),
            itemStyle: { color: i.color },
          })),
        },
      ],
    };
  }, [attr]);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-slate-800/80 bg-[#0d131d] px-4 py-3">
        <div>
          <div className="flex items-center gap-2">
            <BarChart3 className="h-4 w-4 text-emerald-400" />
            <h2 className="text-sm font-semibold text-white">
              Fama-French 5-Factor + Momentum Attribution (Newey-West HAC, L={attr.hac_maxlags ?? 5})
            </h2>
          </div>
          <p className="mt-0.5 font-mono-num text-[11px] text-slate-400">
            Overlap with Official Kenneth French Daily Feed: {attr.start_date} → {attr.end_date} ({attr.n_obs} obs) •
            Stars: * p&lt;0.10, ** p&lt;0.05, *** p&lt;0.01
          </p>
        </div>

        <div className="flex items-center gap-1 rounded border border-slate-800 bg-[#090d14] p-0.5 text-xs">
          <button
            type="button"
            onClick={() => setViewMode('net')}
            className={`rounded px-2.5 py-1 font-medium ${
              viewMode === 'net' ? 'bg-emerald-500/20 text-emerald-300' : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            Net Returns
          </button>
          <button
            type="button"
            onClick={() => setViewMode('gross')}
            className={`rounded px-2.5 py-1 font-medium ${
              viewMode === 'gross' ? 'bg-amber-500/20 text-amber-300' : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            Gross Returns
          </button>
        </div>
      </div>

      {/* Alpha & Fit KPI Strip */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
        <div className="rounded-lg border border-slate-800/90 bg-[#0d131d] p-3.5">
          <div className="text-[11px] uppercase tracking-wider text-slate-400">Annualized Alpha</div>
          <div className={`mt-1 font-mono-num text-xl font-bold ${toneClass(attr.alpha_ann)}`}>
            {fmtPct(attr.alpha_ann, 2, true)} {attr.alpha_sig}
          </div>
          <div className="mt-1 font-mono-num text-[11px] text-slate-500">
            {viewMode === 'net' ? 'Gross' : 'Net'}: {fmtPct(altAttr.alpha_ann, 2, true)} {altAttr.alpha_sig}
          </div>
        </div>
        <div className="rounded-lg border border-slate-800/90 bg-[#0d131d] p-3.5">
          <div className="text-[11px] uppercase tracking-wider text-slate-400">Newey-West t-Stat</div>
          <div className={`mt-1 font-mono-num text-xl font-bold ${toneClass(attr.alpha_tstat)}`}>
            {fmtNum(attr.alpha_tstat, 2, true)}
          </div>
          <div className="mt-1 font-mono-num text-[11px] text-slate-500">p-value: {fmtNum(attr.alpha_pvalue, 4)}</div>
        </div>
        <div className="rounded-lg border border-slate-800/90 bg-[#0d131d] p-3.5">
          <div className="text-[11px] uppercase tracking-wider text-slate-400">Information Ratio</div>
          <div className={`mt-1 font-mono-num text-xl font-bold ${toneClass(attr.information_ratio)}`}>
            {fmtNum(attr.information_ratio, 2)}
          </div>
          <div className="mt-1 font-mono-num text-[11px] text-slate-500">
            Idio Vol: {fmtPct(attr.residual_vol_ann, 2)}
          </div>
        </div>
        <div className="rounded-lg border border-slate-800/90 bg-[#0d131d] p-3.5">
          <div className="text-[11px] uppercase tracking-wider text-slate-400">Factor R² (Adj)</div>
          <div className="mt-1 font-mono-num text-xl font-bold text-sky-300">{fmtPct(attr.r_squared, 1)}</div>
          <div className="mt-1 font-mono-num text-[11px] text-slate-500">
            Adj R²: {fmtPct(attr.adj_r_squared, 1)} (lower = purer alpha)
          </div>
        </div>
        <div className="rounded-lg border border-slate-800/90 bg-[#0d131d] p-3.5">
          <div className="text-[11px] uppercase tracking-wider text-slate-400">Return Decomp.</div>
          <div className="mt-1 font-mono-num text-sm font-semibold text-slate-200">
            α: <span className={toneClass(attr.return_decomposition.alpha_ann)}>{fmtPct(attr.return_decomposition.alpha_ann, 2, true)}</span>
          </div>
          <div className="mt-1 font-mono-num text-[11px] text-slate-400">
            Factors: {fmtPct(attr.return_decomposition.factor_driven_ann, 2, true)}
          </div>
        </div>
      </div>

      {/* Charts */}
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
        <div className="rounded-lg border border-slate-800/90 bg-[#0d131d] p-4">
          <h3 className="mb-1 text-xs font-semibold uppercase tracking-wider text-slate-200">
            Factor Exposure Loadings (Betas) — Solid Bars Statistically Significant (p&lt;0.10)
          </h3>
          <EChartBox option={betaChartOption} height={275} />
        </div>
        <div className="rounded-lg border border-slate-800/90 bg-[#0d131d] p-4">
          <h3 className="mb-1 text-xs font-semibold uppercase tracking-wider text-slate-200">
            Annualized Return Attribution (Alpha vs. Factor Premia)
          </h3>
          <EChartBox option={contribOption} height={275} />
        </div>
      </div>

      {/* Full Regression Table */}
      <div className="overflow-x-auto rounded-lg border border-slate-800/90 bg-[#0d131d]">
        <table className="w-full text-left font-mono-num text-xs">
          <thead>
            <tr className="border-b border-slate-800 bg-[#0a0f18] text-[11px] uppercase tracking-wider text-slate-400">
              <th className="px-4 py-2.5">Factor / Term</th>
              <th className="px-3 py-2.5 text-right">Estimate (Net)</th>
              <th className="px-3 py-2.5 text-right">NW Std Err</th>
              <th className="px-3 py-2.5 text-right">t-Stat</th>
              <th className="px-3 py-2.5 text-right">p-Value</th>
              <th className="px-3 py-2.5 text-center">Sig</th>
              <th className="px-3 py-2.5 text-right">Ann. Contrib</th>
              <th className="px-4 py-2.5 text-right">Gross Estimate</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-800/60">
            <tr className="bg-emerald-950/15 font-semibold">
              <td className="px-4 py-2.5 font-sans text-emerald-300">Annualized Alpha (Intercept × 252)</td>
              <td className={`px-3 py-2.5 text-right ${toneClass(data.summary.attribution_net.alpha_ann)}`}>
                {fmtPct(data.summary.attribution_net.alpha_ann, 2, true)}
              </td>
              <td className="px-3 py-2.5 text-right text-slate-400">
                {fmtPct(data.summary.attribution_net.alpha_se_ann, 2)}
              </td>
              <td className={`px-3 py-2.5 text-right ${toneClass(data.summary.attribution_net.alpha_tstat)}`}>
                {fmtNum(data.summary.attribution_net.alpha_tstat, 2, true)}
              </td>
              <td className="px-3 py-2.5 text-right text-slate-300">
                {fmtNum(data.summary.attribution_net.alpha_pvalue, 4)}
              </td>
              <td className="px-3 py-2.5 text-center text-emerald-300">
                {data.summary.attribution_net.alpha_sig || '—'}
              </td>
              <td className={`px-3 py-2.5 text-right ${toneClass(data.summary.attribution_net.alpha_ann)}`}>
                {fmtPct(data.summary.attribution_net.alpha_ann, 2, true)}
              </td>
              <td className="px-4 py-2.5 text-right text-amber-300">
                {fmtPct(data.summary.attribution_gross.alpha_ann, 2, true)}{' '}
                {data.summary.attribution_gross.alpha_sig}
              </td>
            </tr>
            {data.summary.attribution_net.factors.map((f, idx) => {
              const gf = data.summary.attribution_gross.factors[idx];
              return (
                <tr key={f.factor} className="hover:bg-slate-800/25">
                  <td className="px-4 py-2 font-sans text-slate-200">{f.label}</td>
                  <td className={`px-3 py-2 text-right ${toneClass(f.beta)}`}>{fmtNum(f.beta, 3, true)}</td>
                  <td className="px-3 py-2 text-right text-slate-400">{fmtNum(f.std_err, 3)}</td>
                  <td className="px-3 py-2 text-right text-slate-200">{fmtNum(f.t_stat, 2, true)}</td>
                  <td className="px-3 py-2 text-right text-slate-400">{fmtNum(f.p_value, 4)}</td>
                  <td className="px-3 py-2 text-center font-bold text-amber-300">{f.sig || '—'}</td>
                  <td className={`px-3 py-2 text-right ${toneClass(f.ann_return_contrib)}`}>
                    {fmtPct(f.ann_return_contrib, 2, true)}
                  </td>
                  <td className="px-4 py-2 text-right text-slate-400">
                    {gf ? `${fmtNum(gf.beta, 3, true)} ${gf.sig}` : '—'}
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
