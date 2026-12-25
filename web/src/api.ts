import type {
  BacktestParams,
  BacktestResponse,
  CompareResponse,
  DataIntegrityResponse,
  HealthResponse,
} from './types';

export const DEFAULT_PARAMS: BacktestParams = {
  strategy_id: 'pod_blend',
  rebalance_freq: 'monthly',
  quantile: 0.1,
  weighting: 'equal',
  sector_neutral: true,
  beta_neutral: true,
  max_single_weight: 0.05,
  target_gross_leverage: 2.0,
  vol_targeting: true,
  target_vol_ann: 0.1,
  max_gross_leverage: 3.0,
  execution_mode: 't1_close',
  slippage_bps: 5.0,
  borrow_gc_bps: 25.0,
  borrow_warm_bps: 100.0,
  borrow_htb_bps: 300.0,
  circuit_breaker: true,
  cb_trigger_dd: 0.1,
  cb_recover_dd: 0.05,
  cb_leverage_mult: 0.5,
  reversal_window: 5,
  momentum_vol_scale: false,
  min_dollar_volume: 5_000_000,
  start_date: '2015-01-02',
  end_date: null,
  is_oos_split_date: '2021-12-31',
  stress_window: null,
};

async function fetchJson<T>(url: string, options?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    headers: { 'Content-Type': 'application/json' },
    ...options,
  });
  if (!res.ok) {
    const txt = await res.text();
    throw new Error(`API ${res.status}: ${txt}`);
  }
  return res.json() as Promise<T>;
}

export const api = {
  health: () => fetchJson<HealthResponse>('/api/health'),
  dataIntegrity: () => fetchJson<DataIntegrityResponse>('/api/data-integrity'),
  runBacktest: (params: BacktestParams) =>
    fetchJson<BacktestResponse>('/api/backtest', {
      method: 'POST',
      body: JSON.stringify(params),
    }),
  compare: (params: BacktestParams) =>
    fetchJson<CompareResponse>('/api/compare', {
      method: 'POST',
      body: JSON.stringify(params),
    }),
};

export function fmtPct(v: number | null | undefined, digits = 2, signed = false): string {
  if (v === null || v === undefined || Number.isNaN(v)) return '—';
  const pct = v * 100;
  const sign = signed && pct > 0 ? '+' : '';
  return `${sign}${pct.toFixed(digits)}%`;
}

export function fmtNum(v: number | null | undefined, digits = 2, signed = false): string {
  if (v === null || v === undefined || Number.isNaN(v)) return '—';
  const sign = signed && v > 0 ? '+' : '';
  return `${sign}${v.toFixed(digits)}`;
}

export function fmtBps(v: number | null | undefined, digits = 0): string {
  if (v === null || v === undefined || Number.isNaN(v)) return '—';
  return `${(v * 10000).toFixed(digits)} bps`;
}

export function toneClass(v: number | null | undefined, inverse = false): string {
  if (v === null || v === undefined || Number.isNaN(v)) return 'text-slate-300';
  const positive = inverse ? v < 0 : v > 0;
  const negative = inverse ? v > 0 : v < 0;
  if (positive) return 'text-emerald-400';
  if (negative) return 'text-rose-400';
  return 'text-slate-300';
}
