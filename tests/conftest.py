"""Shared pytest fixtures: deterministic synthetic multi-sector panel + real cached DuckDB panel."""

from __future__ import annotations

import numpy as np
import pandas as pd
import pytest

from quant_core.data.config import CURATED_DIR, GICS_SECTORS
from quant_core.data.store import MarketPanel, load_market_panel


@pytest.fixture(scope="session")
def synthetic_panel() -> MarketPanel:
    """Build a realistic 600-day x 40-stock synthetic panel with multi-sector GICS tags,
    Fama-French factors, SPY benchmark, and strictly filed SEC PIT fundamentals.
    """
    rng = np.random.default_rng(12345)
    dates = pd.bdate_range("2019-01-02", periods=650)
    n_days = len(dates)
    n_assets = 40
    tickers = [f"STK{i:02d}" for i in range(n_assets)]

    # Assign 4 clean GICS sectors (10 stocks each)
    sectors_list = [GICS_SECTORS[i % 4] for i in range(n_assets)]
    sectors = pd.Series(sectors_list, index=tickers, name="gics_sector")

    # Generate market factor + idiosyncratic returns
    spy_ret_arr = rng.normal(0.0004, 0.011, size=n_days)
    true_betas = np.linspace(0.5, 1.7, n_assets)
    idio_vols = np.linspace(0.008, 0.025, n_assets)

    ret_cc_arr = np.zeros((n_days, n_assets), dtype=np.float64)
    ret_ov_arr = np.zeros((n_days, n_assets), dtype=np.float64)
    ret_in_arr = np.zeros((n_days, n_assets), dtype=np.float64)
    for j in range(n_assets):
        eps = rng.normal(0.0, idio_vols[j], size=n_days)
        r_cc = true_betas[j] * spy_ret_arr + eps
        r_ov = 0.35 * r_cc + rng.normal(0.0, 0.003, size=n_days)
        r_in = (1.0 + r_cc) / (1.0 + r_ov) - 1.0
        ret_cc_arr[:, j] = r_cc
        ret_ov_arr[:, j] = r_ov
        ret_in_arr[:, j] = r_in

    adj_close_arr = 100.0 * np.cumprod(1.0 + ret_cc_arr, axis=0)
    adj_open_arr = np.vstack([adj_close_arr[0:1], adj_close_arr[:-1] * (1.0 + ret_ov_arr[1:])])
    volume_arr = rng.uniform(500_000, 5_000_000, size=(n_days, n_assets))
    dollar_vol_arr = adj_close_arr * volume_arr

    # Point-in-time universe: stocks 0..35 always in; stocks 36..39 enter mid-way
    in_uni = np.ones((n_days, n_assets), dtype=bool)
    in_uni[:300, 36:] = False

    # Synthetic Fama-French factors
    ff_df = pd.DataFrame(
        {
            "mkt_rf": spy_ret_arr - 0.0001,
            "smb": rng.normal(0.0, 0.005, size=n_days),
            "hml": rng.normal(0.0, 0.005, size=n_days),
            "rmw": rng.normal(0.0, 0.004, size=n_days),
            "cma": rng.normal(0.0, 0.004, size=n_days),
            "mom": rng.normal(0.0, 0.007, size=n_days),
            "rf": np.full(n_days, 0.0001, dtype=np.float64),
        },
        index=dates,
    )

    # Quarterly SEC PIT fundamentals with explicit realistic 40-day filing lag
    fund_rows = []
    q_ends = pd.date_range("2018-09-30", "2021-09-30", freq="QE")
    for j, tk in enumerate(tickers):
        base_gp = 0.10 + 0.015 * (j % 10)
        for q_end in q_ends:
            filed = q_end + pd.Timedelta(days=int(rng.integers(32, 55)))
            gp = base_gp + float(rng.normal(0.0, 0.02))
            fund_rows.append(
                {
                    "ticker": tk,
                    "cik": 100000 + j,
                    "filed_date": filed,
                    "end_date": q_end,
                    "filing_lag_days": int((filed - q_end).days),
                    "form": "10-Q" if q_end.month != 12 else "10-K",
                    "gp_ttm": gp * 1e9,
                    "opinc_ttm": (gp * 0.5) * 1e9,
                    "assets": 1e9,
                    "gross_profitability": gp,
                    "operating_roa": gp * 0.5,
                }
            )
    fund_df = pd.DataFrame(fund_rows)

    meta_df = pd.DataFrame(
        {
            "ticker": tickers,
            "cik": [100000 + j for j in range(n_assets)],
            "company_name": [f"Synthetic Corp {j}" for j in range(n_assets)],
            "gics_sector": sectors_list,
            "gics_sub_industry": ["Sub"] * n_assets,
            "first_price_date": dates[0],
            "last_price_date": dates[-1],
            "price_row_count": n_days,
            "has_price_data": True,
            "is_delisted_gap": False,
        }
    )

    cov_df = pd.DataFrame(
        {
            "date": dates,
            "sp500_constituent_count": in_uni.sum(axis=1),
            "price_covered_count": in_uni.sum(axis=1),
            "fundamental_covered_count": in_uni.sum(axis=1),
            "coverage_pct": np.ones(n_days),
            "fundamental_coverage_pct": np.ones(n_days),
        }
    )

    return MarketPanel(
        dates=dates,
        tickers=tickers,
        close=pd.DataFrame(adj_close_arr, index=dates, columns=tickers),
        adj_close=pd.DataFrame(adj_close_arr, index=dates, columns=tickers),
        adj_open=pd.DataFrame(adj_open_arr, index=dates, columns=tickers),
        volume=pd.DataFrame(volume_arr, index=dates, columns=tickers),
        dollar_volume=pd.DataFrame(dollar_vol_arr, index=dates, columns=tickers),
        ret_cc=pd.DataFrame(ret_cc_arr, index=dates, columns=tickers),
        ret_ov=pd.DataFrame(ret_ov_arr, index=dates, columns=tickers),
        ret_intra=pd.DataFrame(ret_in_arr, index=dates, columns=tickers),
        in_universe=pd.DataFrame(in_uni, index=dates, columns=tickers),
        spy_ret=pd.Series(spy_ret_arr, index=dates, name="spy_ret"),
        spy_close=pd.Series(100.0 * np.cumprod(1.0 + spy_ret_arr), index=dates, name="spy_close"),
        factors_ff=ff_df,
        sectors=sectors,
        metadata=meta_df,
        fundamentals_pit=fund_df,
        coverage_audit=cov_df,
    )


@pytest.fixture(scope="session")
def real_panel() -> MarketPanel | None:
    """Load the live cached DuckDB/Parquet dataset if ingested."""
    if not (CURATED_DIR / "prices.parquet").exists():
        return None
    return load_market_panel()
