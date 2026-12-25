"""Strictly causal, point-in-time cross-sectional alpha signal generators.

Every function accepts a MarketPanel and returns a (T x N) DataFrame of cross-sectional
scores computed exclusively using information observable at or before close of day `t`.
No future prices, future volatility, future sector means, or future SEC filings are accessed.
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import Any

import numpy as np
import pandas as pd

from quant_core.data.store import MarketPanel

STRATEGY_CATALOG: dict[str, dict[str, Any]] = {
    "momentum_12_1": {
        "id": "momentum_12_1",
        "name": "12–1M Cross-Sectional Momentum",
        "short_name": "12-1M Mom",
        "category": "Price Trend",
        "description": (
            "Jegadeesh-Titman medium-term momentum: cumulative total return from t-252 to t-21, "
            "skipping the most recent 21 trading days to avoid short-term reversal contamination."
        ),
        "default_rebalance": "monthly",
    },
    "reversal_st": {
        "id": "reversal_st",
        "name": "Short-Term Mean Reversion",
        "short_name": "ST Reversal",
        "category": "Stat-Arb / Liquidity",
        "description": (
            "Negative trailing 5-day (configurable) total return capturing short-term liquidity "
            "provision and overreaction mean reversion. High turnover highlights Gross vs. Net cost drag."
        ),
        "default_rebalance": "weekly",
    },
    "low_vol_idio": {
        "id": "low_vol_idio",
        "name": "Idiosyncratic Low-Volatility",
        "short_name": "Idio Low-Vol",
        "category": "Defensive / Risk Anomaly",
        "description": (
            "Long stocks with lowest trailing 126-day market-model residual volatility against SPY, "
            "short highest idiosyncratic volatility. Cleanly separates idiosyncratic vol from raw beta."
        ),
        "default_rebalance": "monthly",
    },
    "quality_pit": {
        "id": "quality_pit",
        "name": "SEC EDGAR PIT Fundamental Quality",
        "short_name": "PIT Quality",
        "category": "Fundamental (SEC XBRL)",
        "description": (
            "Novy-Marx Gross Profitability (TTM Gross Profit / Total Assets, with Operating ROA "
            "fallback for financials) aligned strictly to SEC filing publication date (`filed_date`)."
        ),
        "default_rebalance": "monthly",
    },
    "pod_blend": {
        "id": "pod_blend",
        "name": "Equal-Risk Multi-Strategy Pod Blend",
        "short_name": "Pod Blend",
        "category": "Multi-Pod Risk Parity",
        "description": (
            "Inverse-volatility weighted combination of all 4 orthogonal sleeves using strictly "
            "trailing 63-day realized sleeve volatility (zero look-ahead) for uncorrelated alpha."
        ),
        "default_rebalance": "monthly",
    },
}


@dataclass(frozen=True)
class RollingMarketModel:
    """Strictly causal trailing OLS market-model outputs against SPY."""

    beta_ols: pd.DataFrame
    beta_shrunk: pd.DataFrame
    idio_vol_ann: pd.DataFrame


def compute_rolling_market_model(
    panel: MarketPanel,
    window: int = 126,
    min_periods: int = 63,
    vasicek_shrinkage: float = 0.25,
) -> RollingMarketModel:
    """Vectorized strictly causal rolling OLS of stock daily returns on SPY daily returns.

    At every date `t`, uses exclusively returns in [t - window + 1, t].
    Computes:
      - beta_ols: trailing OLS slope Cov(r_i, r_spy) / Var(r_spy)
      - beta_shrunk: Vasicek shrinkage toward 1.0: (1 - lambda)*beta_ols + lambda*1.0
      - idio_vol_ann: annualized residual standard deviation sqrt(252 * RSS / (n - 2))
    """
    y_df = panel.ret_cc
    x_ser = panel.spy_ret

    y = y_df.to_numpy(dtype=np.float64)
    x = x_ser.to_numpy(dtype=np.float64)[:, None]  # (T, 1)

    valid = np.isfinite(y) & np.isfinite(x)
    y_clean = np.where(valid, y, 0.0)
    x_clean = np.where(valid, x, 0.0)
    m = valid.astype(np.float64)

    def _roll_sum(arr: np.ndarray) -> np.ndarray:
        # Exact causal rolling window sum using pandas rolling on clean float64 frame
        return pd.DataFrame(arr, index=y_df.index, columns=y_df.columns).rolling(
            window=window, min_periods=min_periods
        ).sum().to_numpy(dtype=np.float64)

    n = _roll_sum(m)
    sx = _roll_sum(x_clean)
    sy = _roll_sum(y_clean)
    sxx = _roll_sum(x_clean * x_clean)
    syy = _roll_sum(y_clean * y_clean)
    sxy = _roll_sum(x_clean * y_clean)

    enough = n >= min_periods
    n_safe = np.where(enough, n, np.nan)
    denom_dof = np.where(enough, n - 1.0, np.nan)

    mean_x = sx / n_safe
    mean_y = sy / n_safe

    var_x = (sxx - n_safe * mean_x * mean_x) / denom_dof
    var_y = (syy - n_safe * mean_y * mean_y) / denom_dof
    cov_xy = (sxy - n_safe * mean_x * mean_y) / denom_dof

    # Guard against degenerate zero-variance market windows without division warnings
    var_x_safe = np.where(var_x > 1e-12, var_x, 1.0)
    beta_ols = np.where(var_x > 1e-12, cov_xy / var_x_safe, np.nan)
    # Clip extreme noisy OLS betas from thinly traded names before shrinkage
    beta_ols = np.clip(beta_ols, -3.0, 5.0)
    beta_shrunk = (1.0 - vasicek_shrinkage) * beta_ols + vasicek_shrinkage * 1.0

    # Residual sum of squares: RSS = (n - 1) * (Var(y) - beta * Cov(x, y))
    rss = denom_dof * np.maximum(0.0, var_y - beta_ols * cov_xy)
    idio_var = rss / np.where(enough, np.maximum(n - 2.0, 1.0), np.nan)
    idio_vol_ann = np.sqrt(252.0 * np.maximum(idio_var, 0.0))

    return RollingMarketModel(
        beta_ols=pd.DataFrame(beta_ols, index=y_df.index, columns=y_df.columns),
        beta_shrunk=pd.DataFrame(beta_shrunk, index=y_df.index, columns=y_df.columns),
        idio_vol_ann=pd.DataFrame(idio_vol_ann, index=y_df.index, columns=y_df.columns),
    )


def apply_eligibility_mask(
    scores: pd.DataFrame,
    panel: MarketPanel,
    min_dollar_volume: float = 5_000_000.0,
    trailing_adv: pd.DataFrame | None = None,
) -> pd.DataFrame:
    """Mask signal matrix strictly to point-in-time eligible S&P 500 constituents.

    Conditions at date `t` (all strictly <= t):
      1. Stock is an S&P 500 constituent on date `t` (`panel.in_universe`).
      2. Stock has valid price and return on date `t`.
      3. Trailing 21-day median dollar volume >= min_dollar_volume (liquidity screen).
    """
    adv = trailing_adv if trailing_adv is not None else panel.dollar_volume.rolling(window=21, min_periods=10).median()
    eligible = (
        panel.in_universe
        & panel.adj_close.notna()
        & panel.ret_cc.notna()
        & (adv >= min_dollar_volume)
    )
    return scores.where(eligible, np.nan)


def compute_momentum_12_1(
    panel: MarketPanel,
    lookback: int = 252,
    skip: int = 21,
    vol_scale: bool = False,
    min_dollar_volume: float = 5_000_000.0,
    trailing_adv: pd.DataFrame | None = None,
) -> pd.DataFrame:
    """12-1 Month Cross-Sectional Momentum (strictly causal: adj_close[t-skip] / adj_close[t-lookback] - 1)."""
    p_recent = panel.adj_close.shift(skip)
    p_old = panel.adj_close.shift(lookback)
    raw = (p_recent / p_old) - 1.0

    # Require sufficient valid return history inside the lookback window
    valid_hist = panel.ret_cc.rolling(window=lookback, min_periods=int(lookback * 0.75)).count()
    raw = raw.where(valid_hist >= int(lookback * 0.75), np.nan)

    if vol_scale:
        trail_vol = panel.ret_cc.rolling(window=126, min_periods=63).std().clip(lower=1e-4)
        raw = raw / (trail_vol * np.sqrt(252.0))

    return apply_eligibility_mask(raw, panel, min_dollar_volume=min_dollar_volume, trailing_adv=trailing_adv)


def compute_short_term_reversal(
    panel: MarketPanel,
    window: int = 5,
    min_dollar_volume: float = 5_000_000.0,
    trailing_adv: pd.DataFrame | None = None,
) -> pd.DataFrame:
    """Short-Term Mean Reversion: negative trailing `window`-day cumulative total return."""
    raw = -((panel.adj_close / panel.adj_close.shift(window)) - 1.0)
    # Require contiguous observations over the reversal window
    valid_cnt = panel.ret_cc.rolling(window=window, min_periods=window).count()
    raw = raw.where(valid_cnt >= window, np.nan)
    return apply_eligibility_mask(raw, panel, min_dollar_volume=min_dollar_volume, trailing_adv=trailing_adv)


def compute_idiosyncratic_low_vol(
    panel: MarketPanel,
    window: int = 126,
    market_model: RollingMarketModel | None = None,
    min_dollar_volume: float = 5_000_000.0,
    trailing_adv: pd.DataFrame | None = None,
) -> pd.DataFrame:
    """Idiosyncratic Low-Volatility: negative annualized trailing market-model residual vol."""
    mm = market_model or compute_rolling_market_model(panel, window=window)
    # Guard against near-zero degenerate constant-price artifacts
    raw = -mm.idio_vol_ann.where(mm.idio_vol_ann > 1e-6, np.nan)
    return apply_eligibility_mask(raw, panel, min_dollar_volume=min_dollar_volume, trailing_adv=trailing_adv)


def compute_pit_quality(
    panel: MarketPanel,
    max_staleness_days: int = 400,
    min_dollar_volume: float = 5_000_000.0,
    trailing_adv: pd.DataFrame | None = None,
) -> pd.DataFrame:
    """SEC EDGAR Point-in-Time Fundamental Quality (Gross Profitability with Operating ROA fallback).

    CRITICAL INVARIANT:
      At every trading date `t`, uses ONLY SEC filings with `filed_date <= t` via backward
      searchsorted (`side="right" - 1`). Never aligns by fiscal period end date (`end_date`),
      and restatements filed after `t` are strictly invisible on or before `t`.
    """
    n_dates = len(panel.dates)
    n_tickers = len(panel.tickers)
    out = np.full((n_dates, n_tickers), np.nan, dtype=np.float64)

    fund = panel.fundamentals_pit
    if fund.empty:
        return pd.DataFrame(out, index=panel.dates, columns=panel.tickers)

    trading_ns = panel.dates.to_numpy(dtype="datetime64[ns]").astype(np.int64)
    max_stale_ns = int(max_staleness_days) * 86_400 * 1_000_000_000
    ticker_to_col = {tk: i for i, tk in enumerate(panel.tickers)}

    # Work on clean copy with combined quality metric (Gross Profitability primary, Operating ROA fallback)
    f = fund[["ticker", "filed_date", "end_date", "gross_profitability", "operating_roa"]].copy()
    f["quality"] = f["gross_profitability"].where(f["gross_profitability"].notna(), f["operating_roa"])
    f = f.dropna(subset=["filed_date", "quality"])
    if f.empty:
        return pd.DataFrame(out, index=panel.dates, columns=panel.tickers)

    # Sort strictly by publication date ascending, then end_date ascending so same-day duplicates keep latest period
    f = f.sort_values(["ticker", "filed_date", "end_date"], ascending=[True, True, True])

    for tk, grp in f.groupby("ticker", sort=False):
        col_idx = ticker_to_col.get(str(tk))
        if col_idx is None:
            continue
        # If multiple rows share an identical filed_date, keep the last (latest end_date)
        grp_dedup = grp.drop_duplicates(subset=["filed_date"], keep="last")
        filed_ns = grp_dedup["filed_date"].to_numpy(dtype="datetime64[ns]").astype(np.int64)
        vals = grp_dedup["quality"].to_numpy(dtype=np.float64)

        # For each trading date t, find last index k where filed_ns[k] <= trading_ns[t]
        idx = np.searchsorted(filed_ns, trading_ns, side="right") - 1
        valid = idx >= 0
        if not np.any(valid):
            continue

        matched_idx = np.where(valid, idx, 0)
        age_ns = trading_ns - filed_ns[matched_idx]
        fresh = valid & (age_ns >= 0) & (age_ns <= max_stale_ns)
        out[fresh, col_idx] = vals[matched_idx[fresh]]

    df_out = pd.DataFrame(out, index=panel.dates, columns=panel.tickers)
    return apply_eligibility_mask(df_out, panel, min_dollar_volume=min_dollar_volume, trailing_adv=trailing_adv)


def generate_strategy_signal(
    panel: MarketPanel,
    strategy_id: str,
    market_model: RollingMarketModel | None = None,
    reversal_window: int = 5,
    momentum_vol_scale: bool = False,
    min_dollar_volume: float = 5_000_000.0,
    trailing_adv: pd.DataFrame | None = None,
) -> pd.DataFrame:
    """Dispatch signal calculation by strategy identifier."""
    if strategy_id == "momentum_12_1":
        return compute_momentum_12_1(
            panel,
            vol_scale=momentum_vol_scale,
            min_dollar_volume=min_dollar_volume,
            trailing_adv=trailing_adv,
        )
    if strategy_id == "reversal_st":
        return compute_short_term_reversal(
            panel,
            window=reversal_window,
            min_dollar_volume=min_dollar_volume,
            trailing_adv=trailing_adv,
        )
    if strategy_id == "low_vol_idio":
        return compute_idiosyncratic_low_vol(
            panel,
            market_model=market_model,
            min_dollar_volume=min_dollar_volume,
            trailing_adv=trailing_adv,
        )
    if strategy_id == "quality_pit":
        return compute_pit_quality(
            panel,
            min_dollar_volume=min_dollar_volume,
            trailing_adv=trailing_adv,
        )
    raise ValueError(f"Unknown single strategy_id: {strategy_id!r}")
