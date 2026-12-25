import { ShieldCheck, SlidersHorizontal, Zap, RotateCcw } from 'lucide-react';
import type { BacktestParams, ExecutionMode, RebalanceFreq, StrategyId, WeightingMode } from '../types';
import { DEFAULT_PARAMS } from '../api';

interface ControlRailProps {
  params: BacktestParams;
  onChange: (next: BacktestParams) => void;
  onRun: () => void;
  loading: boolean;
}

const STRATEGIES: Array<{ id: StrategyId; label: string; tag: string }> = [
  { id: 'pod_blend', label: 'Equal-Risk Pod Blend', tag: '4-Pod' },
  { id: 'momentum_12_1', label: '12–1M Momentum', tag: 'Trend' },
  { id: 'reversal_st', label: 'Short-Term Reversal', tag: 'StatArb' },
  { id: 'low_vol_idio', label: 'Idiosyncratic Low-Vol', tag: 'Risk' },
  { id: 'quality_pit', label: 'SEC EDGAR PIT Quality', tag: 'XBRL' },
];

function ToggleRow({
  label,
  hint,
  checked,
  locked,
  onToggle,
}: {
  label: string;
  hint?: string;
  checked: boolean;
  locked?: boolean;
  onToggle?: (v: boolean) => void;
}) {
  return (
    <div className="flex items-center justify-between gap-2 py-1">
      <div>
        <div className="text-xs font-medium text-slate-200">{label}</div>
        {hint && <div className="text-[10px] text-slate-500">{hint}</div>}
      </div>
      <button
        type="button"
        disabled={locked}
        onClick={() => onToggle && onToggle(!checked)}
        className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full border transition-colors ${
          checked
            ? locked
              ? 'border-emerald-500/40 bg-emerald-500/30 cursor-not-allowed'
              : 'border-emerald-400/60 bg-emerald-500/80 cursor-pointer'
            : 'border-slate-700 bg-slate-800 cursor-pointer'
        }`}
      >
        <span
          className={`inline-block h-3.5 w-3.5 transform rounded-full bg-white transition-transform ${
            checked ? 'translate-x-4' : 'translate-x-0.5'
          }`}
        />
      </button>
    </div>
  );
}

function SliderRow({
  label,
  valueLabel,
  min,
  max,
  step,
  value,
  onChange,
}: {
  label: string;
  valueLabel: string;
  min: number;
  max: number;
  step: number;
  value: number;
  onChange: (v: number) => void;
}) {
  return (
    <div className="space-y-1">
      <div className="flex items-center justify-between text-xs">
        <span className="text-slate-400">{label}</span>
        <span className="font-mono-num font-medium text-slate-200">{valueLabel}</span>
      </div>
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(e) => onChange(parseFloat(e.target.value))}
        className="h-1.5 w-full cursor-pointer appearance-none rounded-lg bg-slate-800 accent-emerald-400"
      />
    </div>
  );
}

export function ControlRail({ params, onChange, onRun, loading }: ControlRailProps) {
  const patch = <K extends keyof BacktestParams>(key: K, val: BacktestParams[K]) => {
    onChange({ ...params, [key]: val });
  };

  return (
    <aside className="flex h-full w-80 shrink-0 flex-col border-r border-slate-800/80 bg-[#0b1018]">
      <div className="flex items-center justify-between border-b border-slate-800/80 px-4 py-3">
        <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-slate-300">
          <SlidersHorizontal className="h-3.5 w-3.5 text-emerald-400" />
          Research Parameters
        </div>
        <button
          type="button"
          onClick={() => onChange({ ...DEFAULT_PARAMS })}
          title="Reset to institutional defaults"
          className="flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] text-slate-400 hover:bg-slate-800 hover:text-slate-200"
        >
          <RotateCcw className="h-3 w-3" /> Reset
        </button>
      </div>

      <div className="flex-1 space-y-5 overflow-y-auto px-4 py-4">
        {/* Strategy Sleeve */}
        <section className="space-y-2">
          <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
            1. Strategy Sleeve
          </div>
          <div className="space-y-1">
            {STRATEGIES.map((s) => {
              const active = params.strategy_id === s.id;
              return (
                <button
                  key={s.id}
                  type="button"
                  onClick={() => patch('strategy_id', s.id)}
                  className={`flex w-full items-center justify-between rounded-md border px-2.5 py-2 text-left text-xs transition-all ${
                    active
                      ? 'border-emerald-500/60 bg-emerald-500/10 text-emerald-200 shadow-sm'
                      : 'border-slate-800/80 bg-[#0e141f] text-slate-300 hover:border-slate-700 hover:text-white'
                  }`}
                >
                  <span className="font-medium">{s.label}</span>
                  <span
                    className={`rounded px-1.5 py-0.5 font-mono-num text-[10px] ${
                      active ? 'bg-emerald-500/20 text-emerald-300' : 'bg-slate-800 text-slate-400'
                    }`}
                  >
                    {s.tag}
                  </span>
                </button>
              );
            })}
          </div>

          {params.strategy_id === 'reversal_st' && (
            <div className="pt-1">
              <div className="mb-1 text-[11px] text-slate-400">Reversal Lookback</div>
              <div className="grid grid-cols-3 gap-1">
                {[5, 10, 21].map((d) => (
                  <button
                    key={d}
                    type="button"
                    onClick={() => patch('reversal_window', d)}
                    className={`rounded border py-1 font-mono-num text-xs ${
                      params.reversal_window === d
                        ? 'border-emerald-500/60 bg-emerald-500/15 text-emerald-300'
                        : 'border-slate-800 bg-slate-900 text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    {d}d
                  </button>
                ))}
              </div>
            </div>
          )}

          {params.strategy_id === 'momentum_12_1' && (
            <ToggleRow
              label="Volatility-Scaled Momentum"
              hint="Divide 12-1M return by 126d vol"
              checked={params.momentum_vol_scale}
              onToggle={(v) => patch('momentum_vol_scale', v)}
            />
          )}
        </section>

        {/* Portfolio Neutrality & Construction */}
        <section className="space-y-2.5 border-t border-slate-800/80 pt-4">
          <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
            <ShieldCheck className="h-3.5 w-3.5 text-emerald-400" />
            2. Portfolio Neutrality
          </div>

          <ToggleRow
            label="Dollar-Neutral (∑w = 0)"
            hint="Enforced on every rebalance"
            checked={true}
            locked={true}
          />
          <ToggleRow
            label="GICS Sector-Neutral"
            hint="Zero net exposure per sector"
            checked={params.sector_neutral}
            onToggle={(v) => patch('sector_neutral', v)}
          />
          <ToggleRow
            label="Ex-Ante Beta-Neutral"
            hint="Shrunk 126d rolling SPY beta = 0"
            checked={params.beta_neutral}
            onToggle={(v) => patch('beta_neutral', v)}
          />

          <div className="grid grid-cols-2 gap-2 pt-1">
            <div>
              <label className="mb-1 block text-[11px] text-slate-400">Rebalance</label>
              <select
                value={params.rebalance_freq}
                onChange={(e) => patch('rebalance_freq', e.target.value as RebalanceFreq)}
                className="w-full rounded border border-slate-700/80 bg-[#0e141f] px-2 py-1.5 text-xs text-slate-200 outline-none focus:border-emerald-500"
              >
                <option value="daily">Daily</option>
                <option value="weekly">Weekly</option>
                <option value="biweekly">Bi-Weekly</option>
                <option value="monthly">Monthly</option>
              </select>
            </div>
            <div>
              <label className="mb-1 block text-[11px] text-slate-400">Weighting</label>
              <select
                value={params.weighting}
                onChange={(e) => patch('weighting', e.target.value as WeightingMode)}
                className="w-full rounded border border-slate-700/80 bg-[#0e141f] px-2 py-1.5 text-xs text-slate-200 outline-none focus:border-emerald-500"
              >
                <option value="equal">Equal Deciles</option>
                <option value="zscore">Z-Score Tilt</option>
                <option value="inv_vol">Inverse-Vol</option>
              </select>
            </div>
          </div>

          <SliderRow
            label="Top/Bottom Quantile"
            valueLabel={`${Math.round(params.quantile * 100)}%`}
            min={0.05}
            max={0.30}
            step={0.05}
            value={params.quantile}
            onChange={(v) => patch('quantile', v)}
          />
          <SliderRow
            label="Single-Name Weight Cap"
            valueLabel={`${(params.max_single_weight * 100).toFixed(1)}%`}
            min={0.02}
            max={0.10}
            step={0.005}
            value={params.max_single_weight}
            onChange={(v) => patch('max_single_weight', v)}
          />

          <ToggleRow
            label="Ex-Ante Volatility Target"
            hint="Trailing 63d EWMA risk scaling"
            checked={params.vol_targeting}
            onToggle={(v) => patch('vol_targeting', v)}
          />
          {params.vol_targeting ? (
            <SliderRow
              label="Target Annualized Vol"
              valueLabel={`${(params.target_vol_ann * 100).toFixed(0)}%`}
              min={0.05}
              max={0.20}
              step={0.01}
              value={params.target_vol_ann}
              onChange={(v) => patch('target_vol_ann', v)}
            />
          ) : (
            <SliderRow
              label="Target Gross Leverage"
              valueLabel={`${params.target_gross_leverage.toFixed(1)}x`}
              min={1.0}
              max={3.0}
              step={0.2}
              value={params.target_gross_leverage}
              onChange={(v) => patch('target_gross_leverage', v)}
            />
          )}
        </section>

        {/* Execution Friction & Circuit Breaker */}
        <section className="space-y-2.5 border-t border-slate-800/80 pt-4">
          <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
            <Zap className="h-3.5 w-3.5 text-amber-400" />
            3. Friction & Risk Controls
          </div>

          <div>
            <div className="mb-1 text-[11px] text-slate-400">Execution Lag (Zero Look-Ahead)</div>
            <div className="grid grid-cols-2 gap-1">
              {(
                [
                  { id: 't1_close', label: 't+1 Close' },
                  { id: 't1_open', label: 't+1 Open' },
                ] as Array<{ id: ExecutionMode; label: string }>
              ).map((m) => (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => patch('execution_mode', m.id)}
                  className={`rounded border py-1.5 font-mono-num text-xs ${
                    params.execution_mode === m.id
                      ? 'border-sky-500/60 bg-sky-500/15 text-sky-300'
                      : 'border-slate-800 bg-slate-900 text-slate-400 hover:text-slate-200'
                  }`}
                >
                  {m.label}
                </button>
              ))}
            </div>
          </div>

          <SliderRow
            label="Commission + Slippage"
            valueLabel={`${params.slippage_bps.toFixed(0)} bps`}
            min={0}
            max={25}
            step={1}
            value={params.slippage_bps}
            onChange={(v) => patch('slippage_bps', v)}
          />
          <SliderRow
            label="Borrow Fee — GC Tier"
            valueLabel={`${params.borrow_gc_bps.toFixed(0)} bps/yr`}
            min={0}
            max={100}
            step={5}
            value={params.borrow_gc_bps}
            onChange={(v) => patch('borrow_gc_bps', v)}
          />
          <SliderRow
            label="Borrow Fee — HTB Tier"
            valueLabel={`${params.borrow_htb_bps.toFixed(0)} bps/yr`}
            min={50}
            max={600}
            step={25}
            value={params.borrow_htb_bps}
            onChange={(v) => patch('borrow_htb_bps', v)}
          />

          <ToggleRow
            label="Drawdown Circuit Breaker"
            hint="Cut gross leverage on DD breach"
            checked={params.circuit_breaker}
            onToggle={(v) => patch('circuit_breaker', v)}
          />
          {params.circuit_breaker && (
            <div className="space-y-2 rounded-md border border-rose-500/20 bg-rose-950/15 p-2.5">
              <SliderRow
                label="Trigger Drawdown"
                valueLabel={`-${(params.cb_trigger_dd * 100).toFixed(0)}%`}
                min={0.04}
                max={0.25}
                step={0.01}
                value={params.cb_trigger_dd}
                onChange={(v) => {
                  onChange({
                    ...params,
                    cb_trigger_dd: v,
                    cb_recover_dd: Math.min(params.cb_recover_dd, Number((v * 0.6).toFixed(2))),
                  });
                }}
              />
              <SliderRow
                label="Recovery Threshold"
                valueLabel={`-${(params.cb_recover_dd * 100).toFixed(0)}%`}
                min={0.01}
                max={Math.max(0.02, params.cb_trigger_dd - 0.01)}
                step={0.01}
                value={params.cb_recover_dd}
                onChange={(v) => patch('cb_recover_dd', v)}
              />
              <SliderRow
                label="De-Risk Leverage Mult"
                valueLabel={`${params.cb_leverage_mult.toFixed(2)}x`}
                min={0.25}
                max={0.75}
                step={0.05}
                value={params.cb_leverage_mult}
                onChange={(v) => patch('cb_leverage_mult', v)}
              />
            </div>
          )}
        </section>

        {/* Out-of-Sample Split */}
        <section className="space-y-2 border-t border-slate-800/80 pt-4">
          <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
            4. Chronological IS / OOS Split
          </div>
          <select
            value={params.is_oos_split_date}
            onChange={(e) => patch('is_oos_split_date', e.target.value)}
            className="w-full rounded border border-slate-700/80 bg-[#0e141f] px-2.5 py-1.5 font-mono-num text-xs text-slate-200 outline-none focus:border-emerald-500"
          >
            <option value="2019-12-31">IS: 2015–2019 | OOS: 2020–2026</option>
            <option value="2020-12-31">IS: 2015–2020 | OOS: 2021–2026</option>
            <option value="2021-12-31">IS: 2015–2021 | OOS: 2022–2026</option>
            <option value="2022-12-31">IS: 2015–2022 | OOS: 2023–2026</option>
            <option value="2023-12-31">IS: 2015–2023 | OOS: 2024–2026</option>
          </select>
        </section>
      </div>

      <div className="border-t border-slate-800/80 p-3">
        <button
          type="button"
          onClick={onRun}
          disabled={loading}
          className="flex w-full items-center justify-center gap-2 rounded-md bg-emerald-500 px-3 py-2 text-xs font-semibold text-slate-950 transition hover:bg-emerald-400 disabled:cursor-wait disabled:opacity-60"
        >
          {loading ? 'Running Simulation...' : 'Run Backtest'}
        </button>
      </div>
    </aside>
  );
}
