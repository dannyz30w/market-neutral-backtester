"""Institutional performance metrics and Fama-French 5-Factor + Momentum attribution.

Conventions:
  - Dollar-neutral long/short returns (sum(w)=0) are self-financing excess returns over cash;
    we do NOT double-subtract RF in Sharpe or factor regressions.
  - Factor regressions use OLS with Newey-West HAC standard errors (maxlags=5) to account
    for daily return autocorrelation and heteroskedasticity.
"""

from __future__ import annotations

from typing import Any

import numpy as np
import pandas as pd
import statsmodels.api as sm
from scipy.stats import norm

TRADING_DAYS = 252.0
FACTOR_COLS = ["mkt_rf", "smb", "hml", "rmw", "cma", "mom"]
FACTOR_LABELS = {
    "alpha_ann": "Alpha (Ann.)",
    "mkt_rf": "Mkt-RF",
    "smb": "SMB (Size)",
    "hml": "HML (Value)",
    "rmw": "RMW (Profitability)",
    "cma": "CMA (Investment)",
    "mom": "Mom (UMD)",
}


def compute_equity_and_drawdown(returns: pd.Series) -> tuple[pd.Series, pd.Series]:
    """Compute cumulative equity curve (base 1.0) and underwater drawdown series."""
    r = returns.fillna(0.0).astype(np.float64)
    equity = (1.0 + r).cumprod()
    running_peak = equity.cummax()
    drawdown = (equity / running_peak) - 1.0
    return equity, drawdown


def compute_risk_metrics(
    returns: pd.Series,
    spy_ret: pd.Series | None = None,
    traded_notional: pd.Series | None = None,
    gross_exposure: pd.Series | None = None,
    net_exposure: pd.Series | None = None,
    max_abs_weight: pd.Series | None = None,
    rebalance_executed: pd.Series | None = None,
    is_excess_return: bool = True,
    rf_series: pd.Series | None = None,
) -> dict[str, float]:
    """Compute institutional quant risk & performance statistics on a daily return series."""
    r = returns.dropna().astype(np.float64)
    n = len(r)
    if n < 2:
        return {
            "n_days": float(n),
            "total_return": 0.0,
            "cagr": 0.0,
            "ann_vol": 0.0,
            "sharpe": 0.0,
            "sortino": 0.0,
            "max_drawdown": 0.0,
            "calmar": 0.0,
            "ann_turnover": 0.0,
            "realized_beta_spy": 0.0,
            "var_95_hist": 0.0,
            "var_95_param": 0.0,
            "cvar_95_hist": 0.0,
            "hit_rate": 0.0,
            "avg_gross_exposure": 0.0,
            "avg_net_exposure": 0.0,
            "max_single_weight": 0.0,
            "max_rebalance_weight": 0.0,
        }

    # For long-only benchmarks (e.g., SPY), subtract RF for excess return Sharpe;
    # for self-financing dollar-neutral L/S spreads, returns are already excess returns.
    if not is_excess_return and rf_series is not None:
        rf_aligned = rf_series.reindex(r.index).fillna(0.0).astype(np.float64)
        r_excess = r - rf_aligned
    else:
        r_excess = r

    equity, dd = compute_equity_and_drawdown(r)
    total_ret = float(equity.iloc[-1] - 1.0)
    years = n / TRADING_DAYS
    cagr = float((equity.iloc[-1] ** (1.0 / years)) - 1.0) if equity.iloc[-1] > 0 and years > 0 else -1.0

    daily_mean = float(r_excess.mean())
    daily_std = float(r_excess.std(ddof=1))
    ann_vol = float(r.std(ddof=1) * np.sqrt(TRADING_DAYS))
    sharpe = float((daily_mean / daily_std) * np.sqrt(TRADING_DAYS)) if daily_std > 1e-12 else 0.0

    # Sortino ratio using target downside deviation below 0: sqrt(mean(min(r, 0)^2))
    downside_sq = np.minimum(r_excess.to_numpy(), 0.0) ** 2
    downside_dev = float(np.sqrt(np.mean(downside_sq)))
    sortino = float((daily_mean / downside_dev) * np.sqrt(TRADING_DAYS)) if downside_dev > 1e-12 else 0.0

    max_dd = float(dd.min())  # negative number, e.g., -0.145
    calmar = float(cagr / abs(max_dd)) if abs(max_dd) > 1e-9 else 0.0

    # One-way annualized turnover = (252 / 2) * mean(two-way traded notional)
    if traded_notional is not None:
        to_aligned = traded_notional.reindex(r.index).fillna(0.0)
        ann_turnover = float(0.5 * to_aligned.mean() * TRADING_DAYS)
    else:
        ann_turnover = 0.0

    # Realized OLS beta to SPY
    realized_beta = 0.0
    if spy_ret is not None:
        aligned = pd.concat([r.rename("p"), spy_ret.rename("m")], axis=1).dropna()
        if len(aligned) >= 5:
            var_m = float(aligned["m"].var(ddof=1))
            if var_m > 1e-12:
                cov_pm = float(aligned["p"].cov(aligned["m"]))
                realized_beta = float(cov_pm / var_m)

    # 95% Daily Value-at-Risk (reported as positive loss magnitude, e.g. 0.012 = 1.2% daily VaR)
    r_arr = r.to_numpy()
    q05 = float(np.quantile(r_arr, 0.05))
    var_95_hist = float(max(0.0, -q05))
    z05 = float(norm.ppf(0.05))  # -1.6448536
    var_95_param = float(max(0.0, -(float(r.mean()) + z05 * float(r.std(ddof=1)))))
    tail = r_arr[r_arr <= q05]
    cvar_95_hist = float(max(0.0, -float(np.mean(tail)))) if len(tail) > 0 else var_95_hist

    hit_rate = float(np.mean(r_arr > 0.0))
    avg_gross = float(gross_exposure.reindex(r.index).mean()) if gross_exposure is not None else 0.0
    avg_net = float(net_exposure.reindex(r.index).mean()) if net_exposure is not None else 0.0
    max_w = float(max_abs_weight.reindex(r.index).max()) if max_abs_weight is not None else 0.0
    if max_abs_weight is not None and rebalance_executed is not None:
        w_al = max_abs_weight.reindex(r.index)
        reb_al = rebalance_executed.reindex(r.index).fillna(False).astype(bool)
        max_reb_w = float(w_al[reb_al].max()) if bool(reb_al.any()) else max_w
    else:
        max_reb_w = max_w

    return {
        "n_days": float(n),
        "total_return": total_ret,
        "cagr": cagr,
        "ann_vol": ann_vol,
        "sharpe": sharpe,
        "sortino": sortino,
        "max_drawdown": max_dd,
        "calmar": calmar,
        "ann_turnover": ann_turnover,
        "realized_beta_spy": realized_beta,
        "var_95_hist": var_95_hist,
        "var_95_param": var_95_param,
        "cvar_95_hist": cvar_95_hist,
        "hit_rate": hit_rate,
        "avg_gross_exposure": avg_gross,
        "avg_net_exposure": avg_net,
        "max_single_weight": max_w,
        "max_rebalance_weight": max_reb_w,
    }


def _significance_stars(p_val: float) -> str:
    if not np.isfinite(p_val):
        return ""
    if p_val < 0.01:
        return "***"
    if p_val < 0.05:
        return "**"
    if p_val < 0.10:
        return "*"
    return ""


def run_factor_attribution(
    strategy_ret: pd.Series,
    factors_ff: pd.DataFrame,
    hac_maxlags: int = 5,
    is_excess_return: bool = True,
) -> dict[str, Any]:
    """Regress daily strategy excess returns on Fama-French 5-Factor + Momentum using Newey-West HAC OLS."""
    avail_cols = [c for c in FACTOR_COLS if c in factors_ff.columns]
    cols_needed = avail_cols + (["rf"] if (not is_excess_return and "rf" in factors_ff.columns) else [])
    df = pd.concat([strategy_ret.rename("strat"), factors_ff[cols_needed]], axis=1, sort=True).dropna()

    if len(df) < max(30, len(avail_cols) + 5):
        return {
            "n_obs": int(len(df)),
            "start_date": df.index.min().strftime("%Y-%m-%d") if len(df) else None,
            "end_date": df.index.max().strftime("%Y-%m-%d") if len(df) else None,
            "r_squared": 0.0,
            "adj_r_squared": 0.0,
            "alpha_ann": 0.0,
            "alpha_daily": 0.0,
            "alpha_tstat": 0.0,
            "alpha_pvalue": 1.0,
            "alpha_sig": "",
            "residual_vol_ann": 0.0,
            "information_ratio": 0.0,
            "factors": [],
            "return_decomposition": {
                "total_ann": 0.0,
                "alpha_ann": 0.0,
                "factor_driven_ann": 0.0,
            },
        }

    y = df["strat"].astype(np.float64)
    if not is_excess_return and "rf" in df.columns:
        y = y - df["rf"].astype(np.float64)

    X = sm.add_constant(df[avail_cols].astype(np.float64), has_constant="add")
    model = sm.OLS(y, X).fit(cov_type="HAC", cov_kwds={"maxlags": hac_maxlags})

    alpha_daily = float(model.params["const"])
    alpha_ann = alpha_daily * TRADING_DAYS
    alpha_se_ann = float(model.bse["const"]) * TRADING_DAYS
    alpha_t = float(model.tvalues["const"])
    alpha_p = float(model.pvalues["const"])

    resid_vol_ann = float(np.std(model.resid, ddof=len(avail_cols) + 1) * np.sqrt(TRADING_DAYS))
    info_ratio = float(alpha_ann / resid_vol_ann) if resid_vol_ann > 1e-12 else 0.0

    factor_rows: list[dict[str, Any]] = []
    factor_contrib_ann_total = 0.0
    for col in avail_cols:
        beta = float(model.params[col])
        se = float(model.bse[col])
        tstat = float(model.tvalues[col])
        pval = float(model.pvalues[col])
        ann_contrib = float(beta * df[col].mean() * TRADING_DAYS)
        factor_contrib_ann_total += ann_contrib
        factor_rows.append(
            {
                "factor": col,
                "label": FACTOR_LABELS.get(col, col),
                "beta": beta,
                "std_err": se,
                "ci_low": beta - 1.96 * se,
                "ci_high": beta + 1.96 * se,
                "t_stat": tstat,
                "p_value": pval,
                "sig": _significance_stars(pval),
                "ann_return_contrib": ann_contrib,
            }
        )

    return {
        "n_obs": int(len(df)),
        "start_date": df.index.min().strftime("%Y-%m-%d"),
        "end_date": df.index.max().strftime("%Y-%m-%d"),
        "hac_maxlags": int(hac_maxlags),
        "r_squared": float(model.rsquared),
        "adj_r_squared": float(model.rsquared_adj),
        "alpha_daily": alpha_daily,
        "alpha_ann": alpha_ann,
        "alpha_se_ann": alpha_se_ann,
        "alpha_ci_low": alpha_ann - 1.96 * alpha_se_ann,
        "alpha_ci_high": alpha_ann + 1.96 * alpha_se_ann,
        "alpha_tstat": alpha_t,
        "alpha_pvalue": alpha_p,
        "alpha_sig": _significance_stars(alpha_p),
        "residual_vol_ann": resid_vol_ann,
        "information_ratio": info_ratio,
        "factors": factor_rows,
        "return_decomposition": {
            "total_ann": float(y.mean() * TRADING_DAYS),
            "alpha_ann": alpha_ann,
            "factor_driven_ann": factor_contrib_ann_total,
        },
    }


def compute_rolling_diagnostics(
    net_ret: pd.Series,
    gross_ret: pd.Series,
    spy_ret: pd.Series,
    sharpe_window: int = 252,
    beta_window: int = 126,
) -> pd.DataFrame:
    """Compute strictly causal rolling Sharpe (net & gross) and rolling realized SPY beta."""
    r_net = net_ret.astype(np.float64)
    r_gross = gross_ret.astype(np.float64)
    spy = spy_ret.reindex(r_net.index).astype(np.float64)

    net_mean = r_net.rolling(sharpe_window, min_periods=63).mean()
    net_std = r_net.rolling(sharpe_window, min_periods=63).std()
    roll_sharpe_net = (net_mean / net_std.replace(0.0, np.nan)) * np.sqrt(TRADING_DAYS)

    g_mean = r_gross.rolling(sharpe_window, min_periods=63).mean()
    g_std = r_gross.rolling(sharpe_window, min_periods=63).std()
    roll_sharpe_gross = (g_mean / g_std.replace(0.0, np.nan)) * np.sqrt(TRADING_DAYS)

    cov_ps = r_net.rolling(beta_window, min_periods=42).cov(spy)
    var_s = spy.rolling(beta_window, min_periods=42).var()
    roll_beta_spy = cov_ps / var_s.replace(0.0, np.nan)

    roll_vol_net = r_net.rolling(63, min_periods=21).std() * np.sqrt(TRADING_DAYS)

    return pd.DataFrame(
        {
            "rolling_sharpe_net": roll_sharpe_net,
            "rolling_sharpe_gross": roll_sharpe_gross,
            "rolling_beta_spy": roll_beta_spy,
            "rolling_vol_63d": roll_vol_net,
        },
        index=r_net.index,
    )
