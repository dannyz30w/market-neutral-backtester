export type StrategyId =
  | 'momentum_12_1'
  | 'reversal_st'
  | 'low_vol_idio'
  | 'quality_pit'
  | 'pod_blend';

export type RebalanceFreq = 'daily' | 'weekly' | 'biweekly' | 'monthly';
export type WeightingMode = 'equal' | 'zscore' | 'inv_vol';
export type ExecutionMode = 't1_close' | 't1_open';

export interface BacktestParams {
  strategy_id: StrategyId;
  rebalance_freq: RebalanceFreq;
  quantile: number;
  weighting: WeightingMode;
  sector_neutral: boolean;
  beta_neutral: boolean;
  max_single_weight: number;
  target_gross_leverage: number;
  vol_targeting: boolean;
  target_vol_ann: number;
  max_gross_leverage: number;
  execution_mode: ExecutionMode;
  slippage_bps: number;
  borrow_gc_bps: number;
  borrow_warm_bps: number;
  borrow_htb_bps: number;
  circuit_breaker: boolean;
  cb_trigger_dd: number;
  cb_recover_dd: number;
  cb_leverage_mult: number;
  reversal_window: number;
  momentum_vol_scale: boolean;
  min_dollar_volume: number;
  start_date: string;
  end_date: string | null;
  is_oos_split_date: string;
  stress_window: string | null;
}

export interface RiskMetrics {
  n_days: number;
  total_return: number;
  cagr: number;
  ann_vol: number;
  sharpe: number;
  sortino: number;
  max_drawdown: number;
  calmar: number;
  ann_turnover: number;
  realized_beta_spy: number;
  var_95_hist: number;
  var_95_param: number;
  cvar_95_hist: number;
  hit_rate: number;
  avg_gross_exposure: number;
  avg_net_exposure: number;
  max_single_weight: number;
  max_rebalance_weight: number;
}

export interface FactorRow {
  factor: string;
  label: string;
  beta: number;
  std_err: number;
  ci_low: number;
  ci_high: number;
  t_stat: number;
  p_value: number;
  sig: string;
  ann_return_contrib: number;
}

export interface FactorAttribution {
  n_obs: number;
  start_date: string | null;
  end_date: string | null;
  hac_maxlags?: number;
  r_squared: number;
  adj_r_squared: number;
  alpha_daily: number;
  alpha_ann: number;
  alpha_se_ann?: number;
  alpha_ci_low?: number;
  alpha_ci_high?: number;
  alpha_tstat: number;
  alpha_pvalue: number;
  alpha_sig: string;
  residual_vol_ann: number;
  information_ratio: number;
  factors: FactorRow[];
  return_decomposition: {
    total_ann: number;
    alpha_ann: number;
    factor_driven_ann: number;
  };
}

export interface PeriodSummary {
  start_date: string | null;
  end_date: string | null;
  trading_days: number;
  gross: RiskMetrics;
  net: RiskMetrics;
  spy: RiskMetrics;
  cost_drag: {
    tx_cost_ann: number;
    borrow_cost_ann: number;
    total_cost_ann: number;
    borrow_tiers: { gc_pct: number; warm_pct: number; htb_pct: number };
    circuit_breaker_days: number;
    circuit_breaker_pct: number;
  };
  attribution_net: FactorAttribution;
  attribution_gross: FactorAttribution;
}

export interface TimeseriesPoint {
  date: string;
  eq_gross: number;
  eq_net: number;
  eq_spy: number;
  dd_gross: number;
  dd_net: number;
  dd_spy: number;
  gross_exposure: number;
  net_exposure: number;
  ex_ante_beta: number;
  sector_max_net: number;
  cb_active: boolean;
  rolling_sharpe_net: number | null;
  rolling_sharpe_gross: number | null;
  rolling_beta_spy: number | null;
  rolling_vol_63d: number | null;
}

export interface WalkForwardRow {
  year: number;
  regime: 'In-Sample' | 'Blind OOS';
  trading_days: number;
  gross_return: number;
  net_return: number;
  spy_return: number;
  net_vol: number;
  net_sharpe: number;
  gross_sharpe: number;
  max_drawdown: number;
  realized_beta: number;
  ann_turnover: number;
}

export interface StressRegimeRow {
  id: string;
  label: string;
  start: string;
  end: string;
  note: string;
  gross_return: number;
  net_return: number;
  spy_return: number;
  net_sharpe: number;
  max_drawdown: number;
  spy_max_drawdown: number;
  realized_beta: number;
  cb_active_days: number;
}

export interface PodDetails {
  sleeves: StrategyId[];
  avg_weights: Record<string, number>;
  correlation_matrix: Record<string, Record<string, number>>;
  weight_history: Array<Record<string, number | string>>;
}

export interface BacktestResponse {
  strategy: {
    id: StrategyId;
    name: string;
    short_name: string;
    category: string;
    description: string;
  };
  active_window: string;
  is_oos_split_date: string;
  runtime_ms: number;
  summary: PeriodSummary;
  timeseries: TimeseriesPoint[];
  in_sample: PeriodSummary;
  out_of_sample: PeriodSummary;
  oos_diagnostics: {
    is_sharpe: number;
    oos_sharpe: number;
    sharpe_retention_ratio: number | null;
    is_alpha_ann: number;
    oos_alpha_ann: number;
    is_alpha_tstat: number;
    oos_alpha_tstat: number;
  };
  walk_forward: WalkForwardRow[];
  stress_regimes: StressRegimeRow[];
  pod_details: PodDetails | null;
}

export interface CompareRow {
  strategy_id: StrategyId;
  name: string;
  short_name: string;
  category: string;
  gross_cagr: number;
  net_cagr: number;
  ann_vol: number;
  gross_sharpe: number;
  net_sharpe: number;
  sortino: number;
  max_drawdown: number;
  calmar: number;
  ann_turnover: number;
  realized_beta: number;
  alpha_ann: number;
  alpha_tstat: number;
  alpha_sig: string;
  total_cost_ann: number;
}

export interface CompareResponse {
  strategies: CompareRow[];
  correlation_matrix: Record<string, Record<string, number>>;
  ordered_ids: StrategyId[];
  equity_curves: Array<Record<string, number | string>>;
  pod_avg_weights: Record<string, number>;
  runtime_ms: number;
}

export interface DataIntegrityResponse {
  date_range: { start: string; end: string; trading_days: number };
  factor_range: { start: string; end: string; trading_days: number };
  universe_stats: {
    total_historical_constituents: number;
    tickers_with_price_history: number;
    delisted_price_gaps: number;
    tickers_with_sec_fundamentals: number;
    total_sec_pit_filings: number;
    start_coverage_pct: number;
    end_coverage_pct: number;
    mean_coverage_pct: number;
    median_sec_filing_lag_days: number;
    p90_sec_filing_lag_days: number;
  };
  coverage_series: Array<{
    date: string;
    constituents: number;
    price_covered: number;
    fundamental_covered: number;
    coverage_pct: number;
    fundamental_coverage_pct: number;
  }>;
  filing_lag_histogram: Array<{ bucket: string; count: number }>;
  sector_breakdown: Record<string, number>;
  delisted_gaps_sample: Array<{ ticker: string; company_name: string }>;
  methodology_disclosures: Array<{
    title: string;
    severity: 'mitigated' | 'caveat' | 'info';
    detail: string;
  }>;
}

export interface HealthResponse {
  status: string;
  load_seconds: number;
  trading_days: number;
  tickers: number;
  date_start: string;
  date_end: string;
  sec_filings: number;
}
