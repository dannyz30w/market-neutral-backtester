"""Portfolio neutrality, position-cap, accounting identity, and drawdown circuit-breaker tests."""

from __future__ import annotations

import numpy as np
import pandas as pd
import pytest

from quant_core.data.store import MarketPanel
from quant_core.execution.simulator import ExecutionConfig, run_strategy_simulation
from quant_core.portfolio.constructor import PortfolioConfig
from quant_core.signals.strategies import compute_rolling_market_model, generate_strategy_signal
from quant_core.validation.runner import BacktestRequestConfig, QuantResearchEngine


@pytest.mark.parametrize("sector_neutral", [False, True])
@pytest.mark.parametrize("beta_neutral", [False, True])
@pytest.mark.parametrize("weighting", ["equal", "zscore", "inv_vol"])
def test_exact_neutrality_and_single_name_caps(
    synthetic_panel: MarketPanel,
    sector_neutral: bool,
    beta_neutral: bool,
    weighting: str,
) -> None:
    """Verify dollar neutrality, optional sector neutrality, optional ex-ante beta neutrality,
    and single-name caps on EVERY rebalance date to < 1e-8 tolerance."""
    mm = compute_rolling_market_model(synthetic_panel, window=126)
    sig = generate_strategy_signal(synthetic_panel, "low_vol_idio", market_model=mm, min_dollar_volume=0.0)

    max_cap = 0.12
    port_cfg = PortfolioConfig(
        quantile=0.25,
        weighting=weighting,  # type: ignore[arg-type]
        rebalance_freq="monthly",
        sector_neutral=sector_neutral,
        beta_neutral=beta_neutral,
        max_single_weight=max_cap,
        target_gross_leverage=2.0,
        vol_targeting=False,
    )
    exec_cfg = ExecutionConfig(
        execution_mode="t1_close",
        slippage_bps=7.5,
        borrow_gc_bps=25.0,
        borrow_warm_bps=100.0,
        borrow_htb_bps=300.0,
        start_date="2020-02-03",
    )

    res = run_strategy_simulation(synthetic_panel, sig, "low_vol_idio", port_cfg, exec_cfg, market_model=mm)
    assert len(res.rebalance_weights) >= 10

    sectors_arr = synthetic_panel.sectors.to_numpy(dtype=object)
    unique_secs = [s for s in np.unique(sectors_arr) if s != "Unknown"]
    date_to_idx = {dt: i for i, dt in enumerate(synthetic_panel.dates)}

    for dt, w in res.rebalance_weights.items():
        gross = float(np.sum(np.abs(w)))
        assert gross > 0.5, f"Unexpected near-zero gross book on {dt}"

        # 1) Dollar neutrality: sum(w) == 0
        net = float(np.sum(w))
        assert abs(net) < 1e-8, f"Dollar neutrality violated on {dt}: net={net}"

        # 2) Single-name position cap: max(|w|) <= max_cap
        assert float(np.max(np.abs(w))) <= max_cap + 1e-8, f"Weight cap violated on {dt}"

        # 3) Sector neutrality: sum_{i in sector} w_i == 0
        if sector_neutral:
            for sec in unique_secs:
                sec_net = float(np.sum(w[sectors_arr == sec]))
                assert abs(sec_net) < 1e-8, f"Sector neutrality violated for {sec} on {dt}: {sec_net}"

        # 4) Ex-ante beta neutrality: beta_{t_signal}^T w == 0 (signal formed at dt-1 executed at dt)
        if beta_neutral:
            sig_idx = date_to_idx[dt] - 1
            if sig_idx >= 0:
                b_sig = mm.beta_shrunk.iloc[sig_idx].to_numpy(dtype=np.float64)
                active = np.abs(w) > 1e-12
                ex_beta = float(np.dot(w[active], b_sig[active]))
                assert abs(ex_beta) < 1e-7, f"Ex-ante beta neutrality violated on {dt}: beta={ex_beta}"


@pytest.mark.parametrize("execution_mode", ["t1_close", "t1_open"])
def test_exact_gross_minus_costs_equals_net_accounting(
    synthetic_panel: MarketPanel,
    execution_mode: str,
) -> None:
    """Gross return minus transaction cost minus short borrow cost must equal Net return identically."""
    eng = QuantResearchEngine(synthetic_panel)
    cfg = BacktestRequestConfig(
        strategy_id="pod_blend",
        portfolio=PortfolioConfig(quantile=0.25, rebalance_freq="weekly", sector_neutral=True, beta_neutral=True),
        execution=ExecutionConfig(
            execution_mode=execution_mode,  # type: ignore[arg-type]
            slippage_bps=12.0,
            borrow_gc_bps=30.0,
            borrow_warm_bps=120.0,
            borrow_htb_bps=350.0,
            circuit_breaker=True,
            cb_trigger_dd=0.05,
            cb_recover_dd=0.02,
            start_date="2020-02-03",
        ),
        min_dollar_volume=0.0,
    )
    pod, sleeves = eng.run_raw_simulation(cfg)

    for name, res in {**sleeves, "pod_blend": pod}.items():
        diff = (res.gross_ret - res.tx_cost - res.borrow_cost) - res.net_ret
        max_err = float(diff.abs().max())
        assert max_err < 1e-12, f"Accounting mismatch in {name} ({execution_mode}): max_err={max_err}"
        assert (res.tx_cost >= -1e-15).all(), f"Negative tx_cost in {name}"
        assert (res.borrow_cost >= -1e-15).all(), f"Negative borrow_cost in {name}"
        assert float(res.tx_cost.sum()) > 0.0, f"Expected non-zero tx costs in {name}"
        assert float(res.borrow_cost.sum()) > 0.0, f"Expected non-zero borrow fees in {name}"


def test_drawdown_circuit_breaker_triggers_and_halves_gross_leverage(synthetic_panel: MarketPanel) -> None:
    """Verify drawdown circuit breaker activates when net DD breaches threshold and cuts gross exposure."""
    # Construct a controlled panel where a fixed long/short signal loses -1.5%/day for 12 days then recovers
    dates = synthetic_panel.dates[:120]
    tickers = synthetic_panel.tickers[:10]
    n_days, n_assets = len(dates), len(tickers)

    ret_arr = np.zeros((n_days, n_assets), dtype=np.float64)
    # Longs (top 2: idx 8,9) drop -1.5%/day on days 25..36; Shorts (idx 0,1) rise +1.5%/day -> ~-3%/day L/S loss!
    ret_arr[25:37, 8:] = -0.015
    ret_arr[25:37, :2] = +0.015
    # Recovery on days 45..80
    ret_arr[45:80, 8:] = +0.015
    ret_arr[45:80, :2] = -0.015

    adj_close = 100.0 * np.cumprod(1.0 + ret_arr, axis=0)
    panel = MarketPanel(
        dates=dates,
        tickers=tickers,
        close=pd.DataFrame(adj_close, index=dates, columns=tickers),
        adj_close=pd.DataFrame(adj_close, index=dates, columns=tickers),
        adj_open=pd.DataFrame(adj_close, index=dates, columns=tickers),
        volume=pd.DataFrame(np.full((n_days, n_assets), 1e6), index=dates, columns=tickers),
        dollar_volume=pd.DataFrame(np.full((n_days, n_assets), 1e8), index=dates, columns=tickers),
        ret_cc=pd.DataFrame(ret_arr, index=dates, columns=tickers),
        ret_ov=pd.DataFrame(np.zeros((n_days, n_assets)), index=dates, columns=tickers),
        ret_intra=pd.DataFrame(ret_arr, index=dates, columns=tickers),
        in_universe=pd.DataFrame(np.ones((n_days, n_assets), dtype=bool), index=dates, columns=tickers),
        spy_ret=pd.Series(np.zeros(n_days), index=dates),
        spy_close=pd.Series(np.full(n_days, 100.0), index=dates),
        factors_ff=synthetic_panel.factors_ff.iloc[:n_days].copy(),
        sectors=synthetic_panel.sectors.iloc[:n_assets].copy(),
        metadata=synthetic_panel.metadata.iloc[:n_assets].copy(),
        fundamentals_pit=pd.DataFrame(),
        coverage_audit=synthetic_panel.coverage_audit.iloc[:n_days].copy(),
    )

    # Constant cross-sectional signal: idx 8,9 highest (+), idx 0,1 lowest (-)
    sig = pd.DataFrame(
        np.tile(np.arange(n_assets, dtype=np.float64), (n_days, 1)),
        index=dates,
        columns=tickers,
    )

    port_cfg = PortfolioConfig(
        quantile=0.20,
        weighting="equal",
        rebalance_freq="monthly",
        sector_neutral=False,
        beta_neutral=False,
        max_single_weight=0.60,
        target_gross_leverage=2.0,
        vol_targeting=False,
    )
    exec_cfg = ExecutionConfig(
        execution_mode="t1_close",
        slippage_bps=0.0,
        borrow_gc_bps=0.0,
        borrow_warm_bps=0.0,
        borrow_htb_bps=0.0,
        circuit_breaker=True,
        cb_trigger_dd=0.10,
        cb_recover_dd=0.04,
        cb_leverage_mult=0.50,
        start_date=dates[5].strftime("%Y-%m-%d"),
    )

    res = run_strategy_simulation(panel, sig, "synthetic_cb", port_cfg, exec_cfg)

    # Circuit breaker MUST have triggered during the loss streak
    assert res.circuit_breaker_active.any(), "Circuit breaker failed to trigger on >10% drawdown!"
    first_cb_idx = int(np.argmax(res.circuit_breaker_active.to_numpy()))
    # The day after trigger (t+1 Close execution), gross exposure must halve from ~2.0 to ~1.0!
    assert abs(float(res.gross_exposure.iloc[first_cb_idx + 1]) - 1.0) < 0.05, (
        f"Expected gross exposure ~1.0 after circuit breaker cut, got {res.gross_exposure.iloc[first_cb_idx + 1]}"
    )
    # During recovery, circuit breaker must eventually deactivate and restore gross leverage ~2.0
    assert not bool(res.circuit_breaker_active.iloc[-1]), "Circuit breaker failed to reset after recovery!"
    assert abs(float(res.gross_exposure.iloc[-1]) - 2.0) < 0.10
