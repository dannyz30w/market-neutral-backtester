"""Strictly causal daily execution simulator, friction accounting, and drawdown circuit breaker.

Enforces:
  - Signal at Close(t) executes no earlier than Open(t+1) or Close(t+1).
  - Exact daily accounting identity: net_ret[t] = gross_ret[t] - tx_cost[t] - borrow_cost[t].
  - Point-in-time tiered short-borrow schedule (GC / Warm / HTB) from trailing ADV & volatility.
  - Causal drawdown circuit breaker with hysteresis (de-risks on breach, restores on recovery).
"""

from __future__ import annotations

from dataclasses import dataclass, field
from typing import Literal

import numpy as np
import pandas as pd

from quant_core.data.store import MarketPanel
from quant_core.portfolio.constructor import (
    PortfolioConfig,
    construct_single_day_weights,
    get_rebalance_mask,
)
from quant_core.signals.strategies import RollingMarketModel, compute_rolling_market_model

ExecutionMode = Literal["t1_close", "t1_open"]


@dataclass(frozen=True)
class ExecutionConfig:
    execution_mode: ExecutionMode = "t1_close"
    slippage_bps: float = 5.0  # Commission + slippage in bps per dollar traded
    borrow_gc_bps: float = 25.0  # Annualized bps for General Collateral (top 70% liquid/low-vol)
    borrow_warm_bps: float = 100.0  # Annualized bps for Warm tier (next 20%)
    borrow_htb_bps: float = 300.0  # Annualized bps for Hard-to-Borrow (bottom 10% ADV or top 10% vol)
    circuit_breaker: bool = False
    cb_trigger_dd: float = 0.10  # Trigger when net drawdown <= -10%
    cb_recover_dd: float = 0.05  # Recover when net drawdown >= -5%
    cb_leverage_mult: float = 0.50  # Halve gross leverage while circuit breaker active
    start_date: str | None = "2015-01-02"
    end_date: str | None = None


@dataclass
class BacktestResult:
    """Complete daily output of a single strategy or multi-strategy pod simulation."""

    strategy_id: str
    dates: pd.DatetimeIndex
    gross_ret: pd.Series
    net_ret: pd.Series
    tx_cost: pd.Series
    borrow_cost: pd.Series
    traded_notional: pd.Series  # Two-way dollar traded per $1 NAV; one-way = 0.5 * traded_notional
    gross_exposure: pd.Series
    net_exposure: pd.Series
    long_count: pd.Series
    short_count: pd.Series
    max_abs_weight: pd.Series
    ex_ante_beta: pd.Series
    sector_max_net: pd.Series
    circuit_breaker_active: pd.Series
    rebalance_executed: pd.Series
    rebalance_weights: dict[pd.Timestamp, np.ndarray] = field(default_factory=dict)
    tickers: list[str] = field(default_factory=list)
    borrow_tier_breakdown: dict[str, float] = field(default_factory=dict)
    sleeve_weights: pd.DataFrame | None = None  # Populated for pod_blend


def precompute_causal_rank_masks(panel: MarketPanel) -> tuple[np.ndarray, np.ndarray, np.ndarray, pd.DataFrame]:
    """Precompute strictly causal (<= t) borrow-tier masks, 63d inv vol, and 21d ADV once per panel."""
    adv21 = panel.dollar_volume.rolling(window=21, min_periods=10).median()
    vol63 = panel.ret_cc.rolling(window=63, min_periods=21).std()

    adv_in = adv21.where(panel.in_universe, np.nan)
    vol_in = vol63.where(panel.in_universe, np.nan)

    adv_pct = adv_in.rank(axis=1, pct=True)
    vol_pct = vol_in.rank(axis=1, pct=True)

    htb_mask = ((adv_pct <= 0.10) | (vol_pct >= 0.90)).to_numpy(dtype=bool)
    warm_mask = (((adv_pct <= 0.30) | (vol_pct >= 0.70)) & (~htb_mask)).to_numpy(dtype=bool)
    inv_vol_arr = (1.0 / vol63.clip(lower=1e-4)).to_numpy(dtype=np.float64)
    return htb_mask, warm_mask, inv_vol_arr, adv21


def compute_causal_borrow_tiers(
    panel: MarketPanel,
    exec_cfg: ExecutionConfig,
    precomputed_masks: tuple[np.ndarray, np.ndarray] | None = None,
) -> pd.DataFrame:
    """Assign daily annualized short-borrow rates (bps) strictly from trailing <= t data."""
    if precomputed_masks is not None:
        htb_mask, warm_mask = precomputed_masks
    else:
        htb_mask, warm_mask, _, _ = precompute_causal_rank_masks(panel)

    bps = np.full(panel.close.shape, float(exec_cfg.borrow_gc_bps), dtype=np.float64)
    bps = np.where(warm_mask, float(exec_cfg.borrow_warm_bps), bps)
    bps = np.where(htb_mask, float(exec_cfg.borrow_htb_bps), bps)
    return pd.DataFrame(bps, index=panel.dates, columns=panel.tickers)


def run_strategy_simulation(
    panel: MarketPanel,
    signals: pd.DataFrame,
    strategy_id: str,
    port_cfg: PortfolioConfig,
    exec_cfg: ExecutionConfig,
    market_model: RollingMarketModel | None = None,
    borrow_bps_df: pd.DataFrame | None = None,
    inv_vol_arr: np.ndarray | None = None,
) -> BacktestResult:
    """Run strictly causal day-by-day portfolio construction and execution accounting."""
    mm = market_model or compute_rolling_market_model(panel, window=126)
    borrow_df = borrow_bps_df if borrow_bps_df is not None else compute_causal_borrow_tiers(panel, exec_cfg)

    if inv_vol_arr is None:
        trail_vol63 = panel.ret_cc.rolling(window=63, min_periods=21).std()
        inv_vol_arr = (1.0 / trail_vol63.clip(lower=1e-4)).to_numpy(dtype=np.float64)

    dates = panel.dates
    n_days = len(dates)
    n_assets = len(panel.tickers)

    sig_arr = signals.to_numpy(dtype=np.float64)
    ret_cc_arr = panel.ret_cc.to_numpy(dtype=np.float64)
    ret_ov_arr = panel.ret_ov.to_numpy(dtype=np.float64)
    ret_in_arr = panel.ret_intra.to_numpy(dtype=np.float64)
    beta_arr = mm.beta_shrunk.to_numpy(dtype=np.float64)
    borrow_arr = borrow_df.to_numpy(dtype=np.float64)
    sectors_arr = panel.sectors.to_numpy(dtype=object)
    unique_secs = [s for s in np.unique(sectors_arr) if s != "Unknown"]
    sector_mat = (
        np.vstack([(sectors_arr == s).astype(np.float64) for s in unique_secs])
        if unique_secs
        else np.zeros((0, n_assets), dtype=np.float64)
    )

    # Determine active trading window (keeping pre-start rows purely as causal warmup)
    start_ts = pd.Timestamp(exec_cfg.start_date) if exec_cfg.start_date else dates[0]
    end_ts = pd.Timestamp(exec_cfg.end_date) if exec_cfg.end_date else dates[-1]
    start_idx = int(np.searchsorted(dates.to_numpy(dtype="datetime64[ns]"), np.datetime64(start_ts, "ns"), side="left"))
    end_idx = int(np.searchsorted(dates.to_numpy(dtype="datetime64[ns]"), np.datetime64(end_ts, "ns"), side="right")) - 1
    start_idx = max(0, min(start_idx, n_days - 1))
    end_idx = max(start_idx, min(end_idx, n_days - 1))

    # Rebalance schedule computed on the live slice (first day of live window triggers initial build)
    live_dates = dates[start_idx : end_idx + 1]
    n_live = len(live_dates)
    rebal_mask_live = get_rebalance_mask(live_dates, port_cfg.rebalance_freq)

    # Pre-allocate live output arrays
    gross_ret = np.zeros(n_live, dtype=np.float64)
    net_ret = np.zeros(n_live, dtype=np.float64)
    tx_cost = np.zeros(n_live, dtype=np.float64)
    borrow_cost = np.zeros(n_live, dtype=np.float64)
    traded_notional = np.zeros(n_live, dtype=np.float64)
    gross_exp = np.zeros(n_live, dtype=np.float64)
    net_exp = np.zeros(n_live, dtype=np.float64)
    long_cnt = np.zeros(n_live, dtype=np.int32)
    short_cnt = np.zeros(n_live, dtype=np.int32)
    max_abs_w = np.zeros(n_live, dtype=np.float64)
    ex_ante_beta = np.zeros(n_live, dtype=np.float64)
    sector_max_net = np.zeros(n_live, dtype=np.float64)
    cb_active_arr = np.zeros(n_live, dtype=bool)
    rebal_exec_arr = np.zeros(n_live, dtype=bool)
    rebalance_weights: dict[pd.Timestamp, np.ndarray] = {}

    w_held = np.zeros(n_assets, dtype=np.float64)
    pending_target: np.ndarray | None = None
    nav_net = 1.0
    peak_net = 1.0
    cb_active = False

    gc_notional_sum = 0.0
    warm_notional_sum = 0.0
    htb_notional_sum = 0.0

    slippage_rate = float(exec_cfg.slippage_bps) / 10_000.0
    vol_lb = int(port_cfg.vol_lookback)

    for k in range(n_live):
        t = start_idx + k
        dt = dates[t]

        # Borrow rates quoted prior to session `t` (strictly causal: uses t-1 when t > 0)
        b_idx = max(0, t - 1)
        bps_today = borrow_arr[b_idx]

        if exec_cfg.execution_mode == "t1_close":
            # 1) Realize Close(t-1) -> Close(t) return on previously held positions
            r_t = np.where(np.isfinite(ret_cc_arr[t]), ret_cc_arr[t], 0.0)
            g_ret = float(np.dot(w_held, r_t))

            # 2) Accrue short borrow fee on short book held during day `t`
            short_mask = w_held < -1e-12
            if np.any(short_mask):
                short_abs = np.abs(w_held[short_mask])
                short_bps = bps_today[short_mask]
                b_cost = float(np.sum(short_abs * (short_bps / 10_000.0) / 252.0))
                gc_notional_sum += float(np.sum(short_abs[short_bps <= exec_cfg.borrow_gc_bps + 1e-6]))
                warm_notional_sum += float(
                    np.sum(
                        short_abs[
                            (short_bps > exec_cfg.borrow_gc_bps + 1e-6)
                            & (short_bps < exec_cfg.borrow_htb_bps - 1e-6)
                        ]
                    )
                )
                htb_notional_sum += float(np.sum(short_abs[short_bps >= exec_cfg.borrow_htb_bps - 1e-6]))
            else:
                b_cost = 0.0

            # 3) Drift positions to Close(t)
            denom = max(1.0 + g_ret, 1e-6)
            w_drift = w_held * (1.0 + r_t) / denom

            # 4) Execute pending rebalance order scheduled from Close(t-1) at Close(t)
            if pending_target is not None:
                traded = float(np.sum(np.abs(pending_target - w_drift)))
                t_cost = traded * slippage_rate
                w_post = pending_target.copy()
                rebal_exec_arr[k] = True
                rebalance_weights[dt] = w_post.copy()
                pending_target = None
            else:
                traded = 0.0
                t_cost = 0.0
                w_post = w_drift

        elif exec_cfg.execution_mode == "t1_open":
            # 1) Overnight gap Close(t-1) -> Open(t) earned strictly on prior held book
            r_ov = np.where(np.isfinite(ret_ov_arr[t]), ret_ov_arr[t], 0.0)
            g_ov = float(np.dot(w_held, r_ov))
            w_open_drift = w_held * (1.0 + r_ov) / max(1.0 + g_ov, 1e-6)

            # 2) Execute pending rebalance scheduled from Close(t-1) at Open(t)
            if pending_target is not None:
                traded = float(np.sum(np.abs(pending_target - w_open_drift)))
                t_cost = traded * slippage_rate
                w_intraday = pending_target.copy()
                rebal_exec_arr[k] = True
                rebalance_weights[dt] = w_intraday.copy()
                pending_target = None
            else:
                traded = 0.0
                t_cost = 0.0
                w_intraday = w_open_drift

            # 3) Intraday session Open(t) -> Close(t) earned on w_intraday
            r_in = np.where(np.isfinite(ret_in_arr[t]), ret_in_arr[t], 0.0)
            g_in = float(np.dot(w_intraday, r_in))
            g_ret = (1.0 + g_ov) * (1.0 + g_in) - 1.0

            # 4) Short borrow fee accrued on intraday held short positions
            short_mask = w_intraday < -1e-12
            if np.any(short_mask):
                short_abs = np.abs(w_intraday[short_mask])
                short_bps = bps_today[short_mask]
                b_cost = float(np.sum(short_abs * (short_bps / 10_000.0) / 252.0))
                gc_notional_sum += float(np.sum(short_abs[short_bps <= exec_cfg.borrow_gc_bps + 1e-6]))
                warm_notional_sum += float(
                    np.sum(
                        short_abs[
                            (short_bps > exec_cfg.borrow_gc_bps + 1e-6)
                            & (short_bps < exec_cfg.borrow_htb_bps - 1e-6)
                        ]
                    )
                )
                htb_notional_sum += float(np.sum(short_abs[short_bps >= exec_cfg.borrow_htb_bps - 1e-6]))
            else:
                b_cost = 0.0

            w_post = w_intraday * (1.0 + r_in) / max(1.0 + g_in, 1e-6)
        else:
            raise ValueError(f"Unsupported execution_mode: {exec_cfg.execution_mode!r}")

        # Exact net return identity
        n_ret = g_ret - t_cost - b_cost

        gross_ret[k] = g_ret
        tx_cost[k] = t_cost
        borrow_cost[k] = b_cost
        net_ret[k] = n_ret
        traded_notional[k] = traded

        # Diagnostics on end-of-day book w_post
        gross_exp[k] = float(np.sum(np.abs(w_post)))
        net_exp[k] = float(np.sum(w_post))
        long_cnt[k] = int(np.sum(w_post > 1e-8))
        short_cnt[k] = int(np.sum(w_post < -1e-8))
        max_abs_w[k] = float(np.max(np.abs(w_post))) if n_assets > 0 else 0.0

        b_valid = np.where(np.isfinite(beta_arr[t]), beta_arr[t], 1.0)
        ex_ante_beta[k] = float(np.dot(w_post, b_valid))
        if sector_mat.shape[0] > 0 and gross_exp[k] > 1e-8:
            sector_max_net[k] = float(np.max(np.abs(sector_mat @ w_post)))
        else:
            sector_max_net[k] = 0.0

        # Update causal net equity & drawdown circuit breaker strictly through Close(t)
        nav_net *= 1.0 + n_ret
        if nav_net > peak_net:
            peak_net = nav_net
        dd_t = (nav_net / peak_net) - 1.0

        prev_cb = cb_active
        if exec_cfg.circuit_breaker:
            if not cb_active and dd_t <= -abs(exec_cfg.cb_trigger_dd):
                cb_active = True
            elif cb_active and dd_t >= -abs(exec_cfg.cb_recover_dd):
                cb_active = False
        else:
            cb_active = False

        cb_active_arr[k] = cb_active
        cb_flipped = cb_active != prev_cb

        # At Close(t), generate target weights strictly from data <= t to execute at t+1!
        if rebal_mask_live[k] or cb_flipped:
            risk_scalar = float(exec_cfg.cb_leverage_mult) if cb_active else 1.0
            trail_start = max(0, t - vol_lb + 1)
            ret_trail = ret_cc_arr[trail_start : t + 1, :]
            target_w, _ = construct_single_day_weights(
                scores_t=sig_arr[t],
                sectors_all=sectors_arr,
                betas_t=beta_arr[t],
                inv_vol_t=inv_vol_arr[t],
                ret_trail=ret_trail,
                cfg=port_cfg,
                risk_scalar=risk_scalar,
            )
            if float(np.sum(np.abs(target_w))) > 1e-8:
                pending_target = target_w

        w_held = w_post

    tot_short = gc_notional_sum + warm_notional_sum + htb_notional_sum
    if tot_short > 1e-12:
        tier_breakdown = {
            "gc_pct": round(100.0 * gc_notional_sum / tot_short, 2),
            "warm_pct": round(100.0 * warm_notional_sum / tot_short, 2),
            "htb_pct": round(100.0 * htb_notional_sum / tot_short, 2),
        }
    else:
        tier_breakdown = {"gc_pct": 0.0, "warm_pct": 0.0, "htb_pct": 0.0}

    return BacktestResult(
        strategy_id=strategy_id,
        dates=live_dates,
        gross_ret=pd.Series(gross_ret, index=live_dates, name="gross_ret"),
        net_ret=pd.Series(net_ret, index=live_dates, name="net_ret"),
        tx_cost=pd.Series(tx_cost, index=live_dates, name="tx_cost"),
        borrow_cost=pd.Series(borrow_cost, index=live_dates, name="borrow_cost"),
        traded_notional=pd.Series(traded_notional, index=live_dates, name="traded_notional"),
        gross_exposure=pd.Series(gross_exp, index=live_dates, name="gross_exposure"),
        net_exposure=pd.Series(net_exp, index=live_dates, name="net_exposure"),
        long_count=pd.Series(long_cnt, index=live_dates, name="long_count"),
        short_count=pd.Series(short_cnt, index=live_dates, name="short_count"),
        max_abs_weight=pd.Series(max_abs_w, index=live_dates, name="max_abs_weight"),
        ex_ante_beta=pd.Series(ex_ante_beta, index=live_dates, name="ex_ante_beta"),
        sector_max_net=pd.Series(sector_max_net, index=live_dates, name="sector_max_net"),
        circuit_breaker_active=pd.Series(cb_active_arr, index=live_dates, name="circuit_breaker_active"),
        rebalance_executed=pd.Series(rebal_exec_arr, index=live_dates, name="rebalance_executed"),
        rebalance_weights=rebalance_weights,
        tickers=list(panel.tickers),
        borrow_tier_breakdown=tier_breakdown,
    )


def build_equal_risk_pod_blend(
    sleeve_results: dict[str, BacktestResult],
    exec_cfg: ExecutionConfig,
    vol_window: int = 63,
    min_sleeve_weight: float = 0.10,
    max_sleeve_weight: float = 0.45,
) -> BacktestResult:
    """Combine independent strategy sleeves into a strictly causal Equal-Risk Pod Blend.

    Modeling convention (unnetted multi-pod accounting):
      - Each sleeve executes its own standalone book and incurs its own slippage and borrow costs.
      - On every trading day `t`, sleeve capital allocation weights `omega_k[t]` are inversely
        proportional to each sleeve's trailing 63-day realized net volatility strictly through `t-1`
        (zero look-ahead), bounded in [10%, 45%].
      - Because opposing trades and positions across pods are not internally crossed, blended costs
        represent a conservative upper bound relative to a central risk book; daily sleeve-weight
        re-scaling does not charge separate capital-reallocation turnover.
      - Exact accounting identity holds day-by-day:
          net_ret_pod[t] = gross_ret_pod[t] - tx_cost_pod[t] - borrow_cost_pod[t].
    """
    sleeve_ids = list(sleeve_results.keys())
    if not sleeve_ids:
        raise ValueError("sleeve_results cannot be empty.")

    ref = sleeve_results[sleeve_ids[0]]
    dates = ref.dates
    n_days = len(dates)
    n_sleeves = len(sleeve_ids)

    net_mat = np.column_stack([sleeve_results[s].net_ret.reindex(dates).fillna(0.0).to_numpy() for s in sleeve_ids])
    gross_mat = np.column_stack([sleeve_results[s].gross_ret.reindex(dates).fillna(0.0).to_numpy() for s in sleeve_ids])
    tx_mat = np.column_stack([sleeve_results[s].tx_cost.reindex(dates).fillna(0.0).to_numpy() for s in sleeve_ids])
    bor_mat = np.column_stack([sleeve_results[s].borrow_cost.reindex(dates).fillna(0.0).to_numpy() for s in sleeve_ids])
    to_mat = np.column_stack([sleeve_results[s].traded_notional.reindex(dates).fillna(0.0).to_numpy() for s in sleeve_ids])
    gexp_mat = np.column_stack([sleeve_results[s].gross_exposure.reindex(dates).fillna(0.0).to_numpy() for s in sleeve_ids])
    nexp_mat = np.column_stack([sleeve_results[s].net_exposure.reindex(dates).fillna(0.0).to_numpy() for s in sleeve_ids])
    beta_mat = np.column_stack([sleeve_results[s].ex_ante_beta.reindex(dates).fillna(0.0).to_numpy() for s in sleeve_ids])
    sec_mat = np.column_stack([sleeve_results[s].sector_max_net.reindex(dates).fillna(0.0).to_numpy() for s in sleeve_ids])
    lcnt_mat = np.column_stack([sleeve_results[s].long_count.reindex(dates).fillna(0).to_numpy() for s in sleeve_ids])
    scnt_mat = np.column_stack([sleeve_results[s].short_count.reindex(dates).fillna(0).to_numpy() for s in sleeve_ids])
    maxw_mat = np.column_stack([sleeve_results[s].max_abs_weight.reindex(dates).fillna(0.0).to_numpy() for s in sleeve_ids])

    # Trailing realized volatility strictly shifted by 1 day (uses returns <= t-1)
    net_df = pd.DataFrame(net_mat, index=dates, columns=sleeve_ids)
    trail_vol = net_df.rolling(window=vol_window, min_periods=20).std().shift(1).to_numpy(dtype=np.float64)

    # Inverse-vol allocation weights updated monthly (or smoothly daily) — strictly causal!
    omega = np.full((n_days, n_sleeves), 1.0 / n_sleeves, dtype=np.float64)
    for t in range(n_days):
        vols = trail_vol[t]
        if np.all(np.isfinite(vols)) and np.all(vols > 1e-6):
            inv = 1.0 / vols
            w = inv / np.sum(inv)
            w = np.clip(w, min_sleeve_weight, max_sleeve_weight)
            w = w / np.sum(w)
            omega[t] = w

    # Optional portfolio-level drawdown circuit breaker on the blended pod book (strictly causal)
    pod_gross = np.zeros(n_days, dtype=np.float64)
    pod_tx = np.zeros(n_days, dtype=np.float64)
    pod_bor = np.zeros(n_days, dtype=np.float64)
    pod_net = np.zeros(n_days, dtype=np.float64)
    pod_to = np.zeros(n_days, dtype=np.float64)
    pod_gexp = np.zeros(n_days, dtype=np.float64)
    pod_nexp = np.zeros(n_days, dtype=np.float64)
    pod_beta = np.zeros(n_days, dtype=np.float64)
    pod_sec = np.zeros(n_days, dtype=np.float64)
    pod_cb = np.zeros(n_days, dtype=bool)

    nav = 1.0
    peak = 1.0
    cb_active = False
    applied_scalar = 1.0

    for t in range(n_days):
        # Use circuit-breaker scalar decided at Close(t-1) for day t (strictly causal!)
        w_eff = omega[t] * applied_scalar
        pod_gross[t] = float(np.dot(w_eff, gross_mat[t]))
        pod_tx[t] = float(np.dot(w_eff, tx_mat[t]))
        pod_bor[t] = float(np.dot(w_eff, bor_mat[t]))
        pod_net[t] = pod_gross[t] - pod_tx[t] - pod_bor[t]
        pod_to[t] = float(np.dot(w_eff, to_mat[t]))
        pod_gexp[t] = float(np.dot(w_eff, gexp_mat[t]))
        pod_nexp[t] = float(np.dot(w_eff, nexp_mat[t]))
        pod_beta[t] = float(np.dot(w_eff, beta_mat[t]))
        pod_sec[t] = float(np.dot(w_eff, sec_mat[t]))

        nav *= 1.0 + pod_net[t]
        if nav > peak:
            peak = nav
        dd_t = (nav / peak) - 1.0
        if exec_cfg.circuit_breaker:
            if not cb_active and dd_t <= -abs(exec_cfg.cb_trigger_dd):
                cb_active = True
            elif cb_active and dd_t >= -abs(exec_cfg.cb_recover_dd):
                cb_active = False
        else:
            cb_active = False
        pod_cb[t] = cb_active
        applied_scalar = float(exec_cfg.cb_leverage_mult) if cb_active else 1.0

    # Aggregate borrow breakdown average across sleeves
    tier_avg = {
        k: round(float(np.mean([sleeve_results[s].borrow_tier_breakdown.get(k, 0.0) for s in sleeve_ids])), 2)
        for k in ("gc_pct", "warm_pct", "htb_pct")
    }

    return BacktestResult(
        strategy_id="pod_blend",
        dates=dates,
        gross_ret=pd.Series(pod_gross, index=dates, name="gross_ret"),
        net_ret=pd.Series(pod_net, index=dates, name="net_ret"),
        tx_cost=pd.Series(pod_tx, index=dates, name="tx_cost"),
        borrow_cost=pd.Series(pod_bor, index=dates, name="borrow_cost"),
        traded_notional=pd.Series(pod_to, index=dates, name="traded_notional"),
        gross_exposure=pd.Series(pod_gexp, index=dates, name="gross_exposure"),
        net_exposure=pd.Series(pod_nexp, index=dates, name="net_exposure"),
        long_count=pd.Series(np.round(np.mean(lcnt_mat, axis=1)).astype(int), index=dates, name="long_count"),
        short_count=pd.Series(np.round(np.mean(scnt_mat, axis=1)).astype(int), index=dates, name="short_count"),
        max_abs_weight=pd.Series(np.sum(omega * maxw_mat, axis=1), index=dates, name="max_abs_weight"),
        ex_ante_beta=pd.Series(pod_beta, index=dates, name="ex_ante_beta"),
        sector_max_net=pd.Series(pod_sec, index=dates, name="sector_max_net"),
        circuit_breaker_active=pd.Series(pod_cb, index=dates, name="circuit_breaker_active"),
        rebalance_executed=pd.Series(
            np.any(np.column_stack([sleeve_results[s].rebalance_executed.to_numpy() for s in sleeve_ids]), axis=1),
            index=dates,
            name="rebalance_executed",
        ),
        rebalance_weights={},
        tickers=list(ref.tickers),
        borrow_tier_breakdown=tier_avg,
        sleeve_weights=pd.DataFrame(omega, index=dates, columns=sleeve_ids),
    )
