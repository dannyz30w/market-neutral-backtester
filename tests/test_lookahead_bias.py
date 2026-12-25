"""MANDATORY Automated Look-Ahead Bias Verification Suite.

Mutates ALL market data (prices, volumes, returns, SPY, universe membership) AND
SEC EDGAR filings strictly after an arbitrary cutoff date `T` (including injecting
adversarial 10-K/A restatements filed on `T + 1` for historical fiscal periods),
re-runs signal generation, portfolio construction, and full execution simulation,
and asserts BIT-FOR-BIT IDENTICAL weights and returns up through date `T`.
"""

from __future__ import annotations

import numpy as np
import pandas as pd
import pytest

from quant_core.data.store import MarketPanel
from quant_core.execution.simulator import ExecutionConfig
from quant_core.portfolio.constructor import PortfolioConfig
from quant_core.validation.runner import (
    CORE_SLEEVE_IDS,
    BacktestRequestConfig,
    QuantResearchEngine,
)


def _assert_zero_lookahead(
    base_panel: MarketPanel,
    cutoff_date: str,
    start_date: str,
    strategy_id: str,
    execution_mode: str,
    sector_neutral: bool,
    beta_neutral: bool,
    vol_targeting: bool,
    circuit_breaker: bool,
) -> None:
    mutated_panel = base_panel.clone_with_post_cutoff_mutation(cutoff_date=cutoff_date, seed=999)

    eng_base = QuantResearchEngine(base_panel)
    eng_mut = QuantResearchEngine(mutated_panel)

    cfg = BacktestRequestConfig(
        strategy_id=strategy_id,
        portfolio=PortfolioConfig(
            quantile=0.20 if len(base_panel.tickers) < 100 else 0.10,
            weighting="equal",
            rebalance_freq="weekly" if strategy_id == "reversal_st" else "monthly",
            sector_neutral=sector_neutral,
            beta_neutral=beta_neutral,
            max_single_weight=0.10 if len(base_panel.tickers) < 100 else 0.05,
            target_gross_leverage=2.0,
            vol_targeting=vol_targeting,
            target_vol_ann=0.10,
        ),
        execution=ExecutionConfig(
            execution_mode=execution_mode,  # type: ignore[arg-type]
            slippage_bps=5.0,
            borrow_gc_bps=25.0,
            borrow_warm_bps=100.0,
            borrow_htb_bps=300.0,
            circuit_breaker=circuit_breaker,
            cb_trigger_dd=0.04,
            cb_recover_dd=0.02,
            cb_leverage_mult=0.50,
            start_date=start_date,
        ),
        min_dollar_volume=1_000_000.0,
    )

    # 1) Verify raw signals are bit-for-bit identical up through cutoff_date
    cutoff_ts = pd.Timestamp(cutoff_date)
    if strategy_id != "pod_blend":
        sig_base = eng_base.get_signal(strategy_id, min_dollar_volume=cfg.min_dollar_volume).loc[:cutoff_ts]
        sig_mut = eng_mut.get_signal(strategy_id, min_dollar_volume=cfg.min_dollar_volume).loc[:cutoff_ts]
        assert np.array_equal(sig_base.to_numpy(), sig_mut.to_numpy(), equal_nan=True), (
            f"Signal look-ahead detected in {strategy_id} on or before {cutoff_date}!"
        )

    # 2) Verify full simulation outputs are bit-for-bit identical up through cutoff_date
    res_base, _ = eng_base.run_raw_simulation(cfg)
    res_mut, _ = eng_mut.run_raw_simulation(cfg)

    for attr in [
        "gross_ret",
        "net_ret",
        "tx_cost",
        "borrow_cost",
        "traded_notional",
        "gross_exposure",
        "net_exposure",
        "ex_ante_beta",
        "circuit_breaker_active",
    ]:
        s1 = getattr(res_base, attr).loc[:cutoff_ts].to_numpy()
        s2 = getattr(res_mut, attr).loc[:cutoff_ts].to_numpy()
        assert np.array_equal(s1, s2, equal_nan=True), (
            f"Look-ahead leak in {strategy_id} ({execution_mode}) field `{attr}` on or before {cutoff_date}!"
        )

    # 3) Verify every single rebalance weight vector on or before cutoff_date is bit-for-bit identical
    rebal_dates_pre = [dt for dt in res_base.rebalance_weights if dt <= cutoff_ts]
    assert len(rebal_dates_pre) > 0 or strategy_id == "pod_blend"
    for dt in rebal_dates_pre:
        assert dt in res_mut.rebalance_weights, f"Missing rebalance date {dt} in mutated run"
        assert np.array_equal(res_base.rebalance_weights[dt], res_mut.rebalance_weights[dt]), (
            f"Rebalance weights on {dt} changed after post-{cutoff_date} data mutation!"
        )


@pytest.mark.parametrize("strategy_id", CORE_SLEEVE_IDS + ["pod_blend"])
@pytest.mark.parametrize("execution_mode", ["t1_close", "t1_open"])
def test_bit_for_bit_no_lookahead_synthetic(
    synthetic_panel: MarketPanel,
    strategy_id: str,
    execution_mode: str,
) -> None:
    """All 4 strategies + Pod Blend pass strict bit-for-bit post-T mutation test in both execution modes."""
    _assert_zero_lookahead(
        base_panel=synthetic_panel,
        cutoff_date="2020-10-15",
        start_date="2020-02-03",
        strategy_id=strategy_id,
        execution_mode=execution_mode,
        sector_neutral=True,
        beta_neutral=True,
        vol_targeting=True,
        circuit_breaker=True,
    )


def test_sec_edgar_restatement_isolation_strictly_by_filed_date(synthetic_panel: MarketPanel) -> None:
    """Injecting a massive restatement filed on T+1 for an old fiscal period must not change signals <= T,
    and MUST appear starting on T+1."""
    cutoff = pd.Timestamp("2020-10-15")
    mut_panel = synthetic_panel.clone_with_post_cutoff_mutation(cutoff_date=cutoff, seed=7)

    eng_base = QuantResearchEngine(synthetic_panel)
    eng_mut = QuantResearchEngine(mut_panel)

    sig_base = eng_base.get_signal("quality_pit", min_dollar_volume=0.0)
    sig_mut = eng_mut.get_signal("quality_pit", min_dollar_volume=0.0)

    # Bit-for-bit identical on and before cutoff
    assert np.array_equal(
        sig_base.loc[:cutoff].to_numpy(),
        sig_mut.loc[:cutoff].to_numpy(),
        equal_nan=True,
    )
    # Strictly different AFTER cutoff (confirming our adversarial mutation actually took effect!)
    post_mask = sig_base.index > cutoff
    assert not np.array_equal(
        sig_base.loc[post_mask].to_numpy(),
        sig_mut.loc[post_mask].to_numpy(),
        equal_nan=True,
    )


@pytest.mark.parametrize("strategy_id", ["momentum_12_1", "reversal_st", "low_vol_idio", "quality_pit", "pod_blend"])
def test_bit_for_bit_no_lookahead_real_cached_dataset(
    real_panel: MarketPanel | None,
    strategy_id: str,
) -> None:
    """Run mandatory bit-for-bit look-ahead test directly on the live cached DuckDB/Parquet dataset."""
    if real_panel is None:
        pytest.skip("Real cached dataset not yet ingested.")
    _assert_zero_lookahead(
        base_panel=real_panel,
        cutoff_date="2021-06-30",
        start_date="2015-01-02",
        strategy_id=strategy_id,
        execution_mode="t1_close",
        sector_neutral=True,
        beta_neutral=True,
        vol_targeting=True,
        circuit_breaker=True,
    )
