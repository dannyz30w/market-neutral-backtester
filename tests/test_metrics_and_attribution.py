"""Hand-computed analytical verification of Sharpe, Sortino, Max Drawdown, Calmar, VaR, and FF5+Mom Alpha."""

from __future__ import annotations

import numpy as np
import pandas as pd
from scipy.stats import norm

from quant_core.attribution.analytics import (
    TRADING_DAYS,
    compute_risk_metrics,
    run_factor_attribution,
)


def test_metrics_match_hand_computed_synthetic_series() -> None:
    """Verify CAGR, Ann Vol, Sharpe, Sortino, Max Drawdown, Calmar, and 95% VaR against closed-form formulas."""
    # Exact 252-day alternating +2% / -1% series with a controlled 4-day -5% drawdown window
    dates = pd.bdate_range("2020-01-02", periods=252)
    r_arr = np.array([0.02 if i % 2 == 0 else -0.01 for i in range(252)], dtype=np.float64)
    r_arr[100:104] = -0.05
    r = pd.Series(r_arr, index=dates)

    m = compute_risk_metrics(r, is_excess_return=True)

    # Hand-computed exact values
    eq = np.cumprod(1.0 + r_arr)
    expected_total = float(eq[-1] - 1.0)
    expected_cagr = float(eq[-1] ** (252.0 / 252.0) - 1.0)
    expected_mean = float(np.mean(r_arr))
    expected_std = float(np.std(r_arr, ddof=1))
    expected_ann_vol = float(expected_std * np.sqrt(TRADING_DAYS))
    expected_sharpe = float((expected_mean / expected_std) * np.sqrt(TRADING_DAYS))
    expected_dd_dev = float(np.sqrt(np.mean(np.minimum(r_arr, 0.0) ** 2)))
    expected_sortino = float((expected_mean / expected_dd_dev) * np.sqrt(TRADING_DAYS))
    peaks = np.maximum.accumulate(eq)
    expected_max_dd = float(np.min(eq / peaks - 1.0))
    expected_calmar = float(expected_cagr / abs(expected_max_dd))
    expected_var_hist = float(-np.quantile(r_arr, 0.05))
    expected_var_param = float(-(expected_mean + norm.ppf(0.05) * expected_std))

    assert np.isclose(m["total_return"], expected_total, rtol=1e-10)
    assert np.isclose(m["cagr"], expected_cagr, rtol=1e-10)
    assert np.isclose(m["ann_vol"], expected_ann_vol, rtol=1e-10)
    assert np.isclose(m["sharpe"], expected_sharpe, rtol=1e-10)
    assert np.isclose(m["sortino"], expected_sortino, rtol=1e-10)
    assert np.isclose(m["max_drawdown"], expected_max_dd, rtol=1e-10)
    assert np.isclose(m["calmar"], expected_calmar, rtol=1e-10)
    assert np.isclose(m["var_95_hist"], expected_var_hist, rtol=1e-10)
    assert np.isclose(m["var_95_param"], expected_var_param, rtol=1e-10)


def test_factor_attribution_recovers_exact_synthetic_alpha_and_betas() -> None:
    """Construct a synthetic return series with known true annualized alpha and exact FF5+Mom loadings."""
    rng = np.random.default_rng(2026)
    n = 1000
    dates = pd.bdate_range("2018-01-02", periods=n)

    ff = pd.DataFrame(
        {
            "mkt_rf": rng.normal(0.0004, 0.010, size=n),
            "smb": rng.normal(0.0001, 0.006, size=n),
            "hml": rng.normal(0.0001, 0.006, size=n),
            "rmw": rng.normal(0.0001, 0.005, size=n),
            "cma": rng.normal(0.0000, 0.005, size=n),
            "mom": rng.normal(0.0002, 0.008, size=n),
            "rf": np.full(n, 0.0001, dtype=np.float64),
        },
        index=dates,
    )

    true_alpha_ann = 0.08  # +8.0% annualized alpha
    true_betas = {
        "mkt_rf": 0.05,
        "smb": -0.25,
        "hml": 0.40,
        "rmw": 0.55,
        "cma": -0.15,
        "mom": 0.80,
    }
    noise = rng.normal(0.0, 0.0005, size=n)  # tiny noise so exact parameters are tightly recovered
    strat_ret = pd.Series(
        (true_alpha_ann / TRADING_DAYS)
        + sum(beta * ff[col] for col, beta in true_betas.items())
        + noise,
        index=dates,
    )

    attr = run_factor_attribution(strat_ret, ff, hac_maxlags=5, is_excess_return=True)

    assert abs(attr["alpha_ann"] - true_alpha_ann) < 0.005, f"Recovered alpha {attr['alpha_ann']}"
    assert attr["alpha_pvalue"] < 0.01
    assert attr["alpha_sig"] == "***"
    assert attr["r_squared"] > 0.99

    beta_map = {row["factor"]: row["beta"] for row in attr["factors"]}
    for col, true_b in true_betas.items():
        assert abs(beta_map[col] - true_b) < 0.015, f"Factor {col}: expected {true_b}, got {beta_map[col]}"
