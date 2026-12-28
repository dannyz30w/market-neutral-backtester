import type { BacktestParams, ExecutionMode, RebalanceFreq, StrategyId, WeightingMode } from '../types';
import { DEFAULT_PARAMS } from '../api';

interface ControlRailProps {
  params: BacktestParams;
  onChange: (next: BacktestParams) => void;
  onRun: () => void;
  loading: boolean;
}

const STRATEGIES: Array<{ id: StrategyId; label: string; note: string }> = [
  { id: 'pod_blend', label: 'Equal-Risk Pod Blend', note: '4-sleeve' },
  { id: 'momentum_12_1', label: '12–1M Momentum', note: 'price' },
  { id: 'reversal_st', label: 'Short-Term Reversal', note: 'mean rev.' },
  { id: 'low_vol_idio', label: 'Idiosyncratic Low-Vol', note: 'residual' },
  { id: 'quality_pit', label: 'SEC EDGAR PIT Quality', note: 'XBRL' },
];

function CheckRow({
  id,
  label,
  hint,
  checked,
  locked,
  onToggle,
}: {
  id: string;
  label: string;
  hint?: string;
  checked: boolean;
  locked?: boolean;
  onToggle?: (v: boolean) => void;
}) {
  return (
    <label
      htmlFor={id}
      className={`flex items-start justify-between gap-2.5 py-1 ${locked ? 'cursor-default' : 'cursor-pointer'}`}
    >
      <div className="leading-tight">
        <div className="text-[12px] font-medium text-[#141413]">{label}</div>
        {hint && <div className="mt-0.5 text-[10.5px] text-[#78716C]">{hint}</div>}
      </div>
      <input
        id={id}
        type="checkbox"
        checked={checked}
        disabled={locked}
        onChange={(e) => onToggle && onToggle(e.target.checked)}
        className="mt-0.5 h-3.5 w-3.5 shrink-0 cursor-pointer rounded-[2px] border-[#C9C4B8] accent-[#1B365D] disabled:cursor-not-allowed disabled:opacity-60"
      />
    </label>
  );
}

function SliderRow({
  id,
  label,
  valueLabel,
  min,
  max,
  step,
  value,
  onChange,
}: {
  id: string;
  label: string;
  valueLabel: string;
  min: number;
  max: number;
  step: number;
  value: number;
  onChange: (v: number) => void;
}) {
  return (
    <div className="space-y-1.5">
      <div className="flex items-center justify-between text-[11.5px]">
        <label htmlFor={id} className="text-[#57534E]">
          {label}
        </label>
        <span className="font-mono-num font-medium text-[#141413]">{valueLabel}</span>
      </div>
      <input
        id={id}
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(e) => onChange(parseFloat(e.target.value))}
        className="hairline-slider"
      />
    </div>
  );
}

export function ControlRail({ params, onChange, onRun, loading }: ControlRailProps) {
  const patch = <K extends keyof BacktestParams>(key: K, val: BacktestParams[K]) => {
    if (key === 'strategy_id') {
      // Clear sleeve-specific overrides when switching strategies so hidden params never leak into Pod Blend
      onChange({
        ...params,
        strategy_id: val as StrategyId,
        reversal_window: DEFAULT_PARAMS.reversal_window,
        momentum_vol_scale: DEFAULT_PARAMS.momentum_vol_scale,
      });
      return;
    }
    onChange({ ...params, [key]: val });
  };

  return (
    <aside className="flex h-full w-[272px] shrink-0 flex-col border-r border-[#DFDCD2] bg-[#F1EFE9]">
      <div className="flex items-center justify-between border-b border-[#DFDCD2] px-4 py-2.5">
        <span className="text-[11px] font-semibold uppercase tracking-[0.08em] text-[#57534E]">
          Specification
        </span>
        <button
          type="button"
          onClick={() => onChange({ ...DEFAULT_PARAMS })}
          className="text-[11px] font-medium text-[#57534E] underline decoration-[#C9C4B8] underline-offset-2 transition-colors hover:text-[#141413]"
        >
          Reset defaults
        </button>
      </div>

      <div className="flex-1 divide-y divide-[#DFDCD2] overflow-y-auto px-4">
        {/* Strategy Sleeve */}
        <section className="py-3.5">
          <div className="mb-2 text-[10.5px] font-semibold uppercase tracking-[0.07em] text-[#78716C]">
            Strategy Sleeve
          </div>
          <div className="border border-[#DFDCD2] bg-[#FAF9F6]">
            {STRATEGIES.map((s, i) => {
              const active = params.strategy_id === s.id;
              return (
                <button
                  key={s.id}
                  type="button"
                  onClick={() => patch('strategy_id', s.id)}
                  aria-pressed={active}
                  className={`flex w-full items-center justify-between px-2.5 py-1.5 text-left text-[12px] transition-colors ${
                    i > 0 ? 'border-t border-[#ECE9E2]' : ''
                  } ${
                    active
                      ? 'border-l-[3px] border-l-[#1B365D] bg-[#FFFFFF] font-semibold text-[#141413]'
                      : 'border-l-[3px] border-l-transparent text-[#44403C] hover:bg-[#FFFFFF]/70 hover:text-[#141413]'
                  }`}
                >
                  <span>{s.label}</span>
                  <span className="font-mono-num text-[10px] text-[#827C73]">{s.note}</span>
                </button>
              );
            })}
          </div>

          {params.strategy_id === 'reversal_st' && (
            <div className="mt-2.5">
              <div className="mb-1 text-[11px] text-[#57534E]">Lookback Horizon</div>
              <div className="grid grid-cols-3 border border-[#D5D1C7] bg-[#FFFFFF]">
                {[5, 10, 21].map((d, i) => (
                  <button
                    key={d}
                    type="button"
                    onClick={() => patch('reversal_window', d)}
                    className={`py-1 font-mono-num text-[11.5px] transition-colors ${
                      i > 0 ? 'border-l border-[#E2DFD7]' : ''
                    } ${
                      params.reversal_window === d
                        ? 'bg-[#1B365D] font-medium text-white'
                        : 'text-[#57534E] hover:bg-[#F7F6F2]'
                    }`}
                  >
                    {d}d
                  </button>
                ))}
              </div>
            </div>
          )}

          {params.strategy_id === 'momentum_12_1' && (
            <div className="mt-2">
              <CheckRow
                id="mom-vol-scale"
                label="Vol-Scaled Momentum"
                hint="Divide 12–1M return by 126d vol"
                checked={params.momentum_vol_scale}
                onToggle={(v) => patch('momentum_vol_scale', v)}
              />
            </div>
          )}
        </section>

        {/* Portfolio Construction */}
        <section className="space-y-2.5 py-3.5">
          <div className="text-[10.5px] font-semibold uppercase tracking-[0.07em] text-[#78716C]">
            Portfolio Construction
          </div>

          <div className="space-y-1">
            <CheckRow
              id="dollar-neut"
              label="Dollar-Neutral (∑w = 0)"
              hint="Always enforced on rebalance"
              checked={true}
              locked={true}
            />
            <CheckRow
              id="sector-neut"
              label="GICS Sector-Neutral"
              hint="Zero net weight per sector"
              checked={params.sector_neutral}
              onToggle={(v) => patch('sector_neutral', v)}
            />
            <CheckRow
              id="beta-neut"
              label="Ex-Ante Beta-Neutral"
              hint="Shrunk 126d SPY beta = 0"
              checked={params.beta_neutral}
              onToggle={(v) => patch('beta_neutral', v)}
            />
          </div>

          <div className="grid grid-cols-2 gap-2 pt-1">
            <div>
              <label htmlFor="rebal-freq" className="mb-1 block text-[11px] text-[#57534E]">
                Rebalance
              </label>
              <select
                id="rebal-freq"
                value={params.rebalance_freq}
                onChange={(e) => patch('rebalance_freq', e.target.value as RebalanceFreq)}
                className="w-full rounded-[2px] border border-[#D5D1C7] bg-[#FFFFFF] px-2 py-1 text-[11.5px] text-[#141413] outline-none focus:border-[#1B365D]"
              >
                <option value="daily">Daily</option>
                <option value="weekly">Weekly</option>
                <option value="biweekly">Bi-Weekly</option>
                <option value="monthly">Monthly</option>
              </select>
            </div>
            <div>
              <label htmlFor="weighting-mode" className="mb-1 block text-[11px] text-[#57534E]">
                Weighting
              </label>
              <select
                id="weighting-mode"
                value={params.weighting}
                onChange={(e) => patch('weighting', e.target.value as WeightingMode)}
                className="w-full rounded-[2px] border border-[#D5D1C7] bg-[#FFFFFF] px-2 py-1 text-[11.5px] text-[#141413] outline-none focus:border-[#1B365D]"
              >
                <option value="equal">Equal Deciles</option>
                <option value="zscore">Z-Score Tilt</option>
                <option value="inv_vol">Inverse-Vol</option>
              </select>
            </div>
          </div>

          <SliderRow
            id="quantile-slider"
            label="Long / Short Quantile"
            valueLabel={`${Math.round(params.quantile * 100)}%`}
            min={0.05}
            max={0.3}
            step={0.05}
            value={params.quantile}
            onChange={(v) => patch('quantile', v)}
          />
          <SliderRow
            id="cap-slider"
            label="Single-Name Rebal Cap"
            valueLabel={`${(params.max_single_weight * 100).toFixed(1)}%`}
            min={0.02}
            max={0.1}
            step={0.005}
            value={params.max_single_weight}
            onChange={(v) => patch('max_single_weight', v)}
          />

          <CheckRow
            id="vol-target"
            label="Ex-Ante Volatility Target"
            hint="Trailing 63d EWMA risk scaling"
            checked={params.vol_targeting}
            onToggle={(v) => patch('vol_targeting', v)}
          />
          {params.vol_targeting ? (
            <SliderRow
              id="tvol-slider"
              label="Target Annualized Vol"
              valueLabel={`${(params.target_vol_ann * 100).toFixed(0)}%`}
              min={0.05}
              max={0.2}
              step={0.01}
              value={params.target_vol_ann}
              onChange={(v) => patch('target_vol_ann', v)}
            />
          ) : (
            <SliderRow
              id="gross-slider"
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

        {/* Execution & Risk Controls */}
        <section className="space-y-2.5 py-3.5">
          <div className="text-[10.5px] font-semibold uppercase tracking-[0.07em] text-[#78716C]">
            Execution &amp; Risk Controls
          </div>

          <div>
            <div className="mb-1 text-[11px] text-[#57534E]">Signal Execution Lag</div>
            <div className="grid grid-cols-2 border border-[#D5D1C7] bg-[#FFFFFF]">
              {(
                [
                  { id: 't1_close', label: 't+1 Close' },
                  { id: 't1_open', label: 't+1 Open' },
                ] as Array<{ id: ExecutionMode; label: string }>
              ).map((m, i) => (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => patch('execution_mode', m.id)}
                  className={`py-1 font-mono-num text-[11.5px] transition-colors ${
                    i > 0 ? 'border-l border-[#E2DFD7]' : ''
                  } ${
                    params.execution_mode === m.id
                      ? 'bg-[#1B365D] font-medium text-white'
                      : 'text-[#57534E] hover:bg-[#F7F6F2]'
                  }`}
                >
                  {m.label}
                </button>
              ))}
            </div>
          </div>

          <SliderRow
            id="slip-slider"
            label="Commission + Slippage"
            valueLabel={`${params.slippage_bps.toFixed(0)} bps`}
            min={0}
            max={25}
            step={1}
            value={params.slippage_bps}
            onChange={(v) => patch('slippage_bps', v)}
          />
          <SliderRow
            id="gc-slider"
            label="Borrow — GC Tier"
            valueLabel={`${params.borrow_gc_bps.toFixed(0)} bps/yr`}
            min={0}
            max={100}
            step={5}
            value={params.borrow_gc_bps}
            onChange={(v) => patch('borrow_gc_bps', v)}
          />
          <SliderRow
            id="htb-slider"
            label="Borrow — HTB Tier"
            valueLabel={`${params.borrow_htb_bps.toFixed(0)} bps/yr`}
            min={50}
            max={600}
            step={25}
            value={params.borrow_htb_bps}
            onChange={(v) => patch('borrow_htb_bps', v)}
          />

          <CheckRow
            id="cb-toggle"
            label="Drawdown Circuit Breaker"
            hint="De-risk gross book on DD breach"
            checked={params.circuit_breaker}
            onToggle={(v) => patch('circuit_breaker', v)}
          />
          {params.circuit_breaker && (
            <div className="space-y-2 border-l-2 border-[#B42318]/60 bg-[#FAF9F6] py-2 pl-2.5 pr-2">
              <SliderRow
                id="cb-trig-slider"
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
                id="cb-rec-slider"
                label="Recovery Threshold"
                valueLabel={`-${(params.cb_recover_dd * 100).toFixed(0)}%`}
                min={0.01}
                max={Math.max(0.02, params.cb_trigger_dd - 0.01)}
                step={0.01}
                value={params.cb_recover_dd}
                onChange={(v) => patch('cb_recover_dd', v)}
              />
              <SliderRow
                id="cb-mult-slider"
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
        <section className="py-3.5">
          <label
            htmlFor="oos-split"
            className="mb-1.5 block text-[10.5px] font-semibold uppercase tracking-[0.07em] text-[#78716C]"
          >
            In-Sample / Blind OOS Cutoff
          </label>
          <select
            id="oos-split"
            value={params.is_oos_split_date}
            onChange={(e) => patch('is_oos_split_date', e.target.value)}
            className="w-full rounded-[2px] border border-[#D5D1C7] bg-[#FFFFFF] px-2 py-1.5 font-mono-num text-[11px] text-[#141413] outline-none focus:border-[#1B365D]"
          >
            <option value="2019-12-31">IS 2015–2019 · OOS 2020–2026</option>
            <option value="2020-12-31">IS 2015–2020 · OOS 2021–2026</option>
            <option value="2021-12-31">IS 2015–2021 · OOS 2022–2026</option>
            <option value="2022-12-31">IS 2015–2022 · OOS 2023–2026</option>
            <option value="2023-12-31">IS 2015–2023 · OOS 2024–2026</option>
          </select>
        </section>
      </div>

      <div className="border-t border-[#DFDCD2] bg-[#F1EFE9] px-4 py-3">
        <button
          type="button"
          onClick={onRun}
          disabled={loading}
          className="w-full rounded-[2px] bg-[#141413] px-3 py-2 text-[12px] font-medium text-[#F7F6F2] transition-colors hover:bg-[#1B365D] disabled:cursor-wait disabled:opacity-60"
        >
          {loading ? 'Running simulation…' : 'Run simulation'}
        </button>
      </div>
    </aside>
  );
}
