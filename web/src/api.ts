import type {
  BacktestParams,
  BacktestResponse,
  CompareResponse,
  DataIntegrityResponse,
  ExecutionMode,
  HealthResponse,
  RebalanceFreq,
  StrategyId,
  WeightingMode,
} from './types';

export type TabId = 'overview' | 'attribution' | 'validation' | 'compare' | 'integrity';

const VALID_STRATEGIES: StrategyId[] = ['pod_blend', 'momentum_12_1', 'reversal_st', 'low_vol_idio', 'quality_pit'];
const VALID_TABS: TabId[] = ['overview', 'attribution', 'validation', 'compare', 'integrity'];
const VALID_REBAL: RebalanceFreq[] = ['daily', 'weekly', 'biweekly', 'monthly'];
const VALID_WEIGHTING: WeightingMode[] = ['equal', 'zscore', 'inv_vol'];
const VALID_EXEC: ExecutionMode[] = ['t1_close', 't1_open'];
const VALID_WINDOWS = ['covid_2020', 'rate_hike_2022', 'q4_2018', 'blind_oos'];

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

function parseBoolParam(raw: string | null, fallback: boolean): boolean {
  if (raw === '1' || raw === 'true') return true;
  if (raw === '0' || raw === 'false') return false;
  return fallback;
}

function parseNumParam(raw: string | null, fallback: number, min: number, max: number): number {
  if (raw === null) return fallback;
  const parsed = Number(raw);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.min(max, Math.max(min, parsed));
}

/** Parse shareable URL query parameters into initial dashboard state. */
export function parseUrlState(): { params: BacktestParams; tab: TabId } {
  if (typeof window === 'undefined') {
    return { params: { ...DEFAULT_PARAMS }, tab: 'overview' };
  }
  const sp = new URLSearchParams(window.location.search);
  const strategy = sp.get('strategy');
  const tab = sp.get('tab');
  const rebal = sp.get('rebal');
  const weighting = sp.get('w');
  const exec = sp.get('exec');
  const win = sp.get('window');
  const split = sp.get('split');

  const cbTrig = parseNumParam(sp.get('cb_trig'), DEFAULT_PARAMS.cb_trigger_dd, 0.02, 0.5);
  const cbRec = Math.min(
    parseNumParam(sp.get('cb_rec'), DEFAULT_PARAMS.cb_recover_dd, 0.0, 0.45),
    Number((cbTrig * 0.95).toFixed(3)),
  );

  const params: BacktestParams = {
    ...DEFAULT_PARAMS,
    strategy_id: VALID_STRATEGIES.includes(strategy as StrategyId)
      ? (strategy as StrategyId)
      : DEFAULT_PARAMS.strategy_id,
    rebalance_freq: VALID_REBAL.includes(rebal as RebalanceFreq)
      ? (rebal as RebalanceFreq)
      : DEFAULT_PARAMS.rebalance_freq,
    quantile: parseNumParam(sp.get('q'), DEFAULT_PARAMS.quantile, 0.05, 0.35),
    weighting: VALID_WEIGHTING.includes(weighting as WeightingMode)
      ? (weighting as WeightingMode)
      : DEFAULT_PARAMS.weighting,
    sector_neutral: parseBoolParam(sp.get('sector'), DEFAULT_PARAMS.sector_neutral),
    beta_neutral: parseBoolParam(sp.get('beta'), DEFAULT_PARAMS.beta_neutral),
    max_single_weight: parseNumParam(sp.get('cap'), DEFAULT_PARAMS.max_single_weight, 0.01, 0.2),
    target_gross_leverage: parseNumParam(sp.get('gross'), DEFAULT_PARAMS.target_gross_leverage, 0.5, 4.0),
    vol_targeting: parseBoolParam(sp.get('vol'), DEFAULT_PARAMS.vol_targeting),
    target_vol_ann: parseNumParam(sp.get('tvol'), DEFAULT_PARAMS.target_vol_ann, 0.03, 0.3),
    execution_mode: VALID_EXEC.includes(exec as ExecutionMode)
      ? (exec as ExecutionMode)
      : DEFAULT_PARAMS.execution_mode,
    slippage_bps: parseNumParam(sp.get('slip'), DEFAULT_PARAMS.slippage_bps, 0, 100),
    borrow_gc_bps: parseNumParam(sp.get('gc'), DEFAULT_PARAMS.borrow_gc_bps, 0, 500),
    borrow_htb_bps: parseNumParam(sp.get('htb'), DEFAULT_PARAMS.borrow_htb_bps, 0, 2000),
    circuit_breaker: parseBoolParam(sp.get('cb'), DEFAULT_PARAMS.circuit_breaker),
    cb_trigger_dd: cbTrig,
    cb_recover_dd: cbRec,
    cb_leverage_mult: parseNumParam(sp.get('cb_mult'), DEFAULT_PARAMS.cb_leverage_mult, 0.1, 0.95),
    reversal_window: Math.round(parseNumParam(sp.get('rev_win'), DEFAULT_PARAMS.reversal_window, 1, 21)),
    momentum_vol_scale: parseBoolParam(sp.get('mom_vs'), DEFAULT_PARAMS.momentum_vol_scale),
    is_oos_split_date: split && /^\d{4}-\d{2}-\d{2}$/.test(split) ? split : DEFAULT_PARAMS.is_oos_split_date,
    stress_window: win && VALID_WINDOWS.includes(win) ? win : null,
  };

  const resolvedTab: TabId = VALID_TABS.includes(tab as TabId) ? (tab as TabId) : 'overview';
  return { params, tab: resolvedTab };
}

/** Serialize current dashboard state into a compact shareable query string. */
export function buildShareableSearch(params: BacktestParams, tab: TabId): string {
  const sp = new URLSearchParams();
  sp.set('strategy', params.strategy_id);
  if (tab !== 'overview') sp.set('tab', tab);
  if (params.rebalance_freq !== DEFAULT_PARAMS.rebalance_freq) sp.set('rebal', params.rebalance_freq);
  if (params.quantile !== DEFAULT_PARAMS.quantile) sp.set('q', String(params.quantile));
  if (params.weighting !== DEFAULT_PARAMS.weighting) sp.set('w', params.weighting);
  sp.set('sector', params.sector_neutral ? '1' : '0');
  sp.set('beta', params.beta_neutral ? '1' : '0');
  sp.set('vol', params.vol_targeting ? '1' : '0');
  if (params.vol_targeting && params.target_vol_ann !== DEFAULT_PARAMS.target_vol_ann) {
    sp.set('tvol', String(params.target_vol_ann));
  }
  if (!params.vol_targeting && params.target_gross_leverage !== DEFAULT_PARAMS.target_gross_leverage) {
    sp.set('gross', String(params.target_gross_leverage));
  }
  if (params.max_single_weight !== DEFAULT_PARAMS.max_single_weight) sp.set('cap', String(params.max_single_weight));
  if (params.execution_mode !== DEFAULT_PARAMS.execution_mode) sp.set('exec', params.execution_mode);
  if (params.slippage_bps !== DEFAULT_PARAMS.slippage_bps) sp.set('slip', String(params.slippage_bps));
  if (params.borrow_gc_bps !== DEFAULT_PARAMS.borrow_gc_bps) sp.set('gc', String(params.borrow_gc_bps));
  if (params.borrow_htb_bps !== DEFAULT_PARAMS.borrow_htb_bps) sp.set('htb', String(params.borrow_htb_bps));
  sp.set('cb', params.circuit_breaker ? '1' : '0');
  if (params.circuit_breaker && params.cb_trigger_dd !== DEFAULT_PARAMS.cb_trigger_dd) {
    sp.set('cb_trig', String(params.cb_trigger_dd));
  }
  if (params.circuit_breaker && params.cb_recover_dd !== DEFAULT_PARAMS.cb_recover_dd) {
    sp.set('cb_rec', String(params.cb_recover_dd));
  }
  if (params.circuit_breaker && params.cb_leverage_mult !== DEFAULT_PARAMS.cb_leverage_mult) {
    sp.set('cb_mult', String(params.cb_leverage_mult));
  }
  if (params.reversal_window !== DEFAULT_PARAMS.reversal_window) {
    sp.set('rev_win', String(params.reversal_window));
  }
  if (params.momentum_vol_scale) {
    sp.set('mom_vs', '1');
  }
  if (params.is_oos_split_date !== DEFAULT_PARAMS.is_oos_split_date) sp.set('split', params.is_oos_split_date);
  if (params.stress_window) sp.set('window', params.stress_window);
  return `?${sp.toString()}`;
}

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

/** Print-ink directional colors (deep forest green / editorial crimson / warm charcoal). */
export function toneClass(v: number | null | undefined, inverse = false): string {
  if (v === null || v === undefined || Number.isNaN(v)) return 'text-[#57534E]';
  const positive = inverse ? v < 0 : v > 0;
  const negative = inverse ? v > 0 : v < 0;
  if (positive) return 'text-[#0F6B4A]';
  if (negative) return 'text-[#B42318]';
  return 'text-[#141413]';
}

/** Shared editorial ECharts tooltip theme so every chart feels cohesive and print-crisp. */
export const EDITORIAL_TOOLTIP = {
  backgroundColor: '#FFFFFF',
  borderColor: '#D5D1C7',
  borderWidth: 1,
  padding: [8, 10],
  textStyle: {
    color: '#141413',
    fontSize: 11,
    fontFamily: 'IBM Plex Mono',
  },
  extraCssText: 'box-shadow: 0 4px 12px rgba(20, 20, 19, 0.08); border-radius: 2px;',
};
