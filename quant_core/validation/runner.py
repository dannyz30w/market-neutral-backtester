"""End-to-end research orchestrator: single strategy, pod blend, IS/OOS splits, walk-forward, and stress tests."""

from __future__ import annotations

from dataclasses import dataclass
from typing import Any

import numpy as np
import pandas as pd

from quant_core.attribution.analytics import (
    compute_equity_and_drawdown,
    compute_risk_metrics,
    compute_rolling_diagnostics,
    run_factor_attribution,
)
from quant_core.data.store import MarketPanel
from quant_core.execution.simulator import (
    BacktestResult,
    ExecutionConfig,
    build_equal_risk_pod_blend,
    compute_causal_borrow_tiers,
    precompute_causal_rank_masks,
    run_strategy_simulation,
)
from quant_core.portfolio.constructor import PortfolioConfig
from quant_core.signals.strategies import (
    STRATEGY_CATALOG,
    RollingMarketModel,
    compute_rolling_market_model,
    generate_strategy_signal,
)

CORE_SLEEVE_IDS = ["momentum_12_1", "reversal_st", "low_vol_idio", "quality_pit"]

STRESS_WINDOWS: dict[str, dict[str, str]] = {
    "covid_2020": {
        "id": "covid_2020",
        "label": "2020 COVID Shock",
        "start": "2020-02-01",
        "end": "2020-06-30",
        "note": "Pandemic crash (-34% SPY) and historic stimulus rebound",
    },
    "rate_hike_2022": {
        "id": "rate_hike_2022",
        "label": "2022 Rate-Hike Selloff",
        "start": "2022-01-01",
        "end": "2022-12-31",
        "note": "Fed 425bp tightening cycle & growth-to-value factor rotation",
    },
    "q4_2018": {
        "id": "q4_2018",
        "label": "2018 Q4 Selloff",
        "start": "2018-09-20",
        "end": "2019-01-31",
        "note": "Quantitative tightening & liquidity squeeze (-19.8% SPY)",
    },
}


@dataclass(frozen=True)
class BacktestRequestConfig:
    strategy_id: str = "momentum_12_1"
    portfolio: PortfolioConfig = PortfolioConfig()
    execution: ExecutionConfig = ExecutionConfig()
    reversal_window: int = 5
    momentum_vol_scale: bool = False
    min_dollar_volume: float = 5_000_000.0
    is_oos_split_date: str = "2021-12-31"
    stress_window: str | None = None  # None (full), "covid_2020", "rate_hike_2022", "q4_2018", "blind_oos"


def _safe_float(val: Any) -> float | None:
    if val is None or (isinstance(val, float) and (np.isnan(val) or np.isinf(val))):
        return None
    return float(val)


class QuantResearchEngine:
    """Stateful research runner caching read-only precomputed causal market-model, ranks & signals per panel."""

    def __init__(self, panel: MarketPanel) -> None:
        self.panel = panel
        # Precompute strictly causal rolling market model & trailing ADV/vol masks once (~1.5s at startup)
        self.market_model: RollingMarketModel = compute_rolling_market_model(panel, window=126)
        self._htb_mask, self._warm_mask, self._inv_vol_arr, self._adv21 = precompute_causal_rank_masks(panel)
        self._signal_cache: dict[tuple[Any, ...], pd.DataFrame] = {}
        self._sim_cache: dict[tuple[Any, ...], BacktestResult] = {}

    def get_signal(
        self,
        strategy_id: str,
        reversal_window: int = 5,
        momentum_vol_scale: bool = False,
        min_dollar_volume: float = 5_000_000.0,
    ) -> pd.DataFrame:
        key = (strategy_id, int(reversal_window), bool(momentum_vol_scale), float(min_dollar_volume))
        if key not in self._signal_cache:
            self._signal_cache[key] = generate_strategy_signal(
                panel=self.panel,
                strategy_id=strategy_id,
                market_model=self.market_model,
                reversal_window=reversal_window,
                momentum_vol_scale=momentum_vol_scale,
                min_dollar_volume=min_dollar_volume,
                trailing_adv=self._adv21,
            )
        return self._signal_cache[key]

    def _run_single_cached(
        self,
        strategy_id: str,
        cfg: BacktestRequestConfig,
        borrow_df: pd.DataFrame,
    ) -> BacktestResult:
        sim_key = (
            strategy_id,
            cfg.portfolio,
            cfg.execution,
            cfg.reversal_window if strategy_id == "reversal_st" else 0,
            cfg.momentum_vol_scale if strategy_id == "momentum_12_1" else False,
            cfg.min_dollar_volume,
        )
        cached = self._sim_cache.get(sim_key)
        if cached is not None:
            return cached

        sig = self.get_signal(
            strategy_id=strategy_id,
            reversal_window=cfg.reversal_window,
            momentum_vol_scale=cfg.momentum_vol_scale,
            min_dollar_volume=cfg.min_dollar_volume,
        )
        res = run_strategy_simulation(
            panel=self.panel,
            signals=sig,
            strategy_id=strategy_id,
            port_cfg=cfg.portfolio,
            exec_cfg=cfg.execution,
            market_model=self.market_model,
            borrow_bps_df=borrow_df,
            inv_vol_arr=self._inv_vol_arr,
        )
        if len(self._sim_cache) >= 64:
            self._sim_cache.pop(next(iter(self._sim_cache)))
        self._sim_cache[sim_key] = res
        return res

    def run_raw_simulation(self, cfg: BacktestRequestConfig) -> tuple[BacktestResult, dict[str, BacktestResult]]:
        """Execute raw daily simulation for a single strategy or the Equal-Risk Multi-Strategy Pod Blend."""
        borrow_df = compute_causal_borrow_tiers(
            self.panel,
            cfg.execution,
            precomputed_masks=(self._htb_mask, self._warm_mask),
        )

        if cfg.strategy_id == "pod_blend":
            sleeves: dict[str, BacktestResult] = {
                sid: self._run_single_cached(sid, cfg, borrow_df) for sid in CORE_SLEEVE_IDS
            }
            pod = build_equal_risk_pod_blend(sleeves, exec_cfg=cfg.execution)
            return pod, sleeves

        res = self._run_single_cached(cfg.strategy_id, cfg, borrow_df)
        return res, {cfg.strategy_id: res}

    def _slice_result(self, res: BacktestResult, start: str | None, end: str | None) -> BacktestResult:
        mask = np.ones(len(res.dates), dtype=bool)
        if start:
            mask &= res.dates >= pd.Timestamp(start)
        if end:
            mask &= res.dates <= pd.Timestamp(end)
        idx = res.dates[mask]
        return BacktestResult(
            strategy_id=res.strategy_id,
            dates=idx,
            gross_ret=res.gross_ret.loc[idx],
            net_ret=res.net_ret.loc[idx],
            tx_cost=res.tx_cost.loc[idx],
            borrow_cost=res.borrow_cost.loc[idx],
            traded_notional=res.traded_notional.loc[idx],
            gross_exposure=res.gross_exposure.loc[idx],
            net_exposure=res.net_exposure.loc[idx],
            long_count=res.long_count.loc[idx],
            short_count=res.short_count.loc[idx],
            max_abs_weight=res.max_abs_weight.loc[idx],
            ex_ante_beta=res.ex_ante_beta.loc[idx],
            sector_max_net=res.sector_max_net.loc[idx],
            circuit_breaker_active=res.circuit_breaker_active.loc[idx],
            rebalance_executed=res.rebalance_executed.loc[idx],
            rebalance_weights={},
            tickers=res.tickers,
            borrow_tier_breakdown=res.borrow_tier_breakdown,
            sleeve_weights=res.sleeve_weights.loc[idx] if res.sleeve_weights is not None else None,
        )

    def _summarize_period(self, res: BacktestResult) -> dict[str, Any]:
        spy = self.panel.spy_ret.reindex(res.dates)
        rf = self.panel.factors_ff["rf"] if "rf" in self.panel.factors_ff.columns else None
        gross_m = compute_risk_metrics(
            res.gross_ret,
            spy_ret=spy,
            traded_notional=res.traded_notional,
            gross_exposure=res.gross_exposure,
            net_exposure=res.net_exposure,
            max_abs_weight=res.max_abs_weight,
            rebalance_executed=res.rebalance_executed,
            is_excess_return=True,
        )
        net_m = compute_risk_metrics(
            res.net_ret,
            spy_ret=spy,
            traded_notional=res.traded_notional,
            gross_exposure=res.gross_exposure,
            net_exposure=res.net_exposure,
            max_abs_weight=res.max_abs_weight,
            rebalance_executed=res.rebalance_executed,
            is_excess_return=True,
        )
        spy_m = compute_risk_metrics(
            spy.fillna(0.0),
            spy_ret=spy,
            is_excess_return=False,
            rf_series=rf,
        )
        ff_net = run_factor_attribution(res.net_ret, self.panel.factors_ff, hac_maxlags=5, is_excess_return=True)
        ff_gross = run_factor_attribution(res.gross_ret, self.panel.factors_ff, hac_maxlags=5, is_excess_return=True)

        # Annualized cost drag decomposition
        tx_drag_ann = float(res.tx_cost.mean() * 252.0) if len(res.tx_cost) else 0.0
        bor_drag_ann = float(res.borrow_cost.mean() * 252.0) if len(res.borrow_cost) else 0.0
        cb_days = int(res.circuit_breaker_active.sum())
        cb_pct = float(100.0 * cb_days / max(len(res.dates), 1))

        return {
            "start_date": res.dates.min().strftime("%Y-%m-%d") if len(res.dates) else None,
            "end_date": res.dates.max().strftime("%Y-%m-%d") if len(res.dates) else None,
            "trading_days": int(len(res.dates)),
            "gross": gross_m,
            "net": net_m,
            "spy": spy_m,
            "cost_drag": {
                "tx_cost_ann": tx_drag_ann,
                "borrow_cost_ann": bor_drag_ann,
                "total_cost_ann": tx_drag_ann + bor_drag_ann,
                "borrow_tiers": res.borrow_tier_breakdown,
                "circuit_breaker_days": cb_days,
                "circuit_breaker_pct": round(cb_pct, 2),
            },
            "attribution_net": ff_net,
            "attribution_gross": ff_gross,
        }

    def run_backtest_payload(self, cfg: BacktestRequestConfig) -> dict[str, Any]:
        """Run full backtest and return structured JSON-ready analytics payload for the dashboard."""
        full_res, sleeves = self.run_raw_simulation(cfg)

        # Determine active display window if stress window selected
        view_res = full_res
        active_window_label = "Full Period"
        if cfg.stress_window == "blind_oos":
            oos_start = (pd.Timestamp(cfg.is_oos_split_date) + pd.Timedelta(days=1)).strftime("%Y-%m-%d")
            view_res = self._slice_result(full_res, oos_start, None)
            active_window_label = f"Blind OOS (Post {cfg.is_oos_split_date})"
        elif cfg.stress_window and cfg.stress_window in STRESS_WINDOWS:
            sw = STRESS_WINDOWS[cfg.stress_window]
            view_res = self._slice_result(full_res, sw["start"], sw["end"])
            active_window_label = sw["label"]

        summary = self._summarize_period(view_res)

        # Equity curves & underwater drawdowns on the view window
        eq_gross, dd_gross = compute_equity_and_drawdown(view_res.gross_ret)
        eq_net, dd_net = compute_equity_and_drawdown(view_res.net_ret)
        spy_view = self.panel.spy_ret.reindex(view_res.dates).fillna(0.0)
        eq_spy, dd_spy = compute_equity_and_drawdown(spy_view)

        # Rolling diagnostics computed on full_res first (so rolling 252d Sharpe isn't blank at stress window start!)
        roll_full = compute_rolling_diagnostics(
            full_res.net_ret,
            full_res.gross_ret,
            self.panel.spy_ret.reindex(full_res.dates).fillna(0.0),
        )
        roll_view = roll_full.reindex(view_res.dates)

        # Vectorized extraction avoids 45,000+ slow Pandas .loc scalar lookups
        dt_strs = view_res.dates.strftime("%Y-%m-%d").tolist()
        eq_g_arr = eq_gross.to_numpy(dtype=np.float64)
        eq_n_arr = eq_net.to_numpy(dtype=np.float64)
        eq_s_arr = eq_spy.to_numpy(dtype=np.float64)
        dd_g_arr = dd_gross.to_numpy(dtype=np.float64) * 100.0
        dd_n_arr = dd_net.to_numpy(dtype=np.float64) * 100.0
        dd_s_arr = dd_spy.to_numpy(dtype=np.float64) * 100.0
        gexp_arr = view_res.gross_exposure.to_numpy(dtype=np.float64)
        nexp_arr = view_res.net_exposure.to_numpy(dtype=np.float64)
        beta_arr = view_res.ex_ante_beta.to_numpy(dtype=np.float64)
        sec_arr = view_res.sector_max_net.to_numpy(dtype=np.float64)
        cb_arr = view_res.circuit_breaker_active.to_numpy(dtype=bool)
        rs_net_arr = roll_view["rolling_sharpe_net"].to_numpy(dtype=np.float64)
        rs_g_arr = roll_view["rolling_sharpe_gross"].to_numpy(dtype=np.float64)
        rb_arr = roll_view["rolling_beta_spy"].to_numpy(dtype=np.float64)
        rv_arr = roll_view["rolling_vol_63d"].to_numpy(dtype=np.float64)

        timeseries = [
            {
                "date": d_str,
                "eq_gross": round(float(eg), 5),
                "eq_net": round(float(en), 5),
                "eq_spy": round(float(es), 5),
                "dd_gross": round(float(dg), 3),
                "dd_net": round(float(dn), 3),
                "dd_spy": round(float(ds), 3),
                "gross_exposure": round(float(ge), 4),
                "net_exposure": round(float(ne), 5),
                "ex_ante_beta": round(float(eb), 4),
                "sector_max_net": round(float(sm), 5),
                "cb_active": bool(cb),
                "rolling_sharpe_net": _safe_float(float(rsn)),
                "rolling_sharpe_gross": _safe_float(float(rsg)),
                "rolling_beta_spy": _safe_float(float(rb)),
                "rolling_vol_63d": _safe_float(float(rv)),
            }
            for d_str, eg, en, es, dg, dn, ds, ge, ne, eb, sm, cb, rsn, rsg, rb, rv in zip(
                dt_strs,
                eq_g_arr,
                eq_n_arr,
                eq_s_arr,
                dd_g_arr,
                dd_n_arr,
                dd_s_arr,
                gexp_arr,
                nexp_arr,
                beta_arr,
                sec_arr,
                cb_arr,
                rs_net_arr,
                rs_g_arr,
                rb_arr,
                rv_arr,
            )
        ]

        # Strict chronological In-Sample vs. Blind Out-of-Sample split (always computed on full_res)
        split_ts = pd.Timestamp(cfg.is_oos_split_date)
        is_res = self._slice_result(full_res, None, split_ts.strftime("%Y-%m-%d"))
        oos_start_str = (split_ts + pd.Timedelta(days=1)).strftime("%Y-%m-%d")
        oos_res = self._slice_result(full_res, oos_start_str, None)

        is_summary = self._summarize_period(is_res)
        oos_summary = self._summarize_period(oos_res)
        is_sharpe = is_summary["net"]["sharpe"]
        oos_sharpe = oos_summary["net"]["sharpe"]
        sharpe_retention = (oos_sharpe / is_sharpe) if abs(is_sharpe) > 0.05 else None

        # Non-overlapping annual walk-forward stability table
        walk_forward: list[dict[str, Any]] = []
        years = sorted(full_res.dates.year.unique().tolist())
        for yr in years:
            yr_res = self._slice_result(full_res, f"{yr}-01-01", f"{yr}-12-31")
            if len(yr_res.dates) < 20:
                continue
            spy_yr = self.panel.spy_ret.reindex(yr_res.dates).fillna(0.0)
            m_net = compute_risk_metrics(yr_res.net_ret, spy_ret=spy_yr, traded_notional=yr_res.traded_notional)
            m_gross = compute_risk_metrics(yr_res.gross_ret, spy_ret=spy_yr, traded_notional=yr_res.traded_notional)
            m_spy = compute_risk_metrics(spy_yr, spy_ret=spy_yr, is_excess_return=False)
            walk_forward.append(
                {
                    "year": int(yr),
                    "regime": "In-Sample" if yr <= split_ts.year else "Blind OOS",
                    "trading_days": int(len(yr_res.dates)),
                    "gross_return": m_gross["total_return"],
                    "net_return": m_net["total_return"],
                    "spy_return": m_spy["total_return"],
                    "net_vol": m_net["ann_vol"],
                    "net_sharpe": m_net["sharpe"],
                    "gross_sharpe": m_gross["sharpe"],
                    "max_drawdown": m_net["max_drawdown"],
                    "realized_beta": m_net["realized_beta_spy"],
                    "ann_turnover": m_net["ann_turnover"],
                }
            )

        # Stress test regime matrix (always computed across key institutional shocks)
        stress_results: list[dict[str, Any]] = []
        for sw in STRESS_WINDOWS.values():
            sw_res = self._slice_result(full_res, sw["start"], sw["end"])
            if len(sw_res.dates) < 10:
                continue
            spy_sw = self.panel.spy_ret.reindex(sw_res.dates).fillna(0.0)
            m_net = compute_risk_metrics(sw_res.net_ret, spy_ret=spy_sw, traded_notional=sw_res.traded_notional)
            m_gross = compute_risk_metrics(sw_res.gross_ret, spy_ret=spy_sw, traded_notional=sw_res.traded_notional)
            m_spy = compute_risk_metrics(spy_sw, spy_ret=spy_sw, is_excess_return=False)
            stress_results.append(
                {
                    **sw,
                    "gross_return": m_gross["total_return"],
                    "net_return": m_net["total_return"],
                    "spy_return": m_spy["total_return"],
                    "net_sharpe": m_net["sharpe"],
                    "max_drawdown": m_net["max_drawdown"],
                    "spy_max_drawdown": m_spy["max_drawdown"],
                    "realized_beta": m_net["realized_beta_spy"],
                    "cb_active_days": int(sw_res.circuit_breaker_active.sum()),
                }
            )

        # Pod blend sleeve diagnostics if applicable
        pod_details: dict[str, Any] | None = None
        if cfg.strategy_id == "pod_blend" and full_res.sleeve_weights is not None:
            ret_df = pd.DataFrame({sid: sleeves[sid].net_ret for sid in CORE_SLEEVE_IDS})
            corr = ret_df.corr().fillna(0.0)
            avg_w = full_res.sleeve_weights.mean().to_dict()
            # Sample sleeve weights weekly for smooth chart
            sw_df = full_res.sleeve_weights.reindex(view_res.dates).iloc[::5]
            pod_details = {
                "sleeves": CORE_SLEEVE_IDS,
                "avg_weights": {k: round(float(v) * 100.0, 2) for k, v in avg_w.items()},
                "correlation_matrix": {
                    r: {c: round(float(corr.loc[r, c]), 3) for c in CORE_SLEEVE_IDS}
                    for r in CORE_SLEEVE_IDS
                },
                "weight_history": [
                    {
                        "date": dt.strftime("%Y-%m-%d"),
                        **{sid: round(float(sw_df.loc[dt, sid]) * 100.0, 2) for sid in CORE_SLEEVE_IDS},
                    }
                    for dt in sw_df.index
                ],
            }

        return {
            "strategy": STRATEGY_CATALOG.get(cfg.strategy_id, {"id": cfg.strategy_id, "name": cfg.strategy_id}),
            "active_window": active_window_label,
            "is_oos_split_date": cfg.is_oos_split_date,
            "summary": summary,
            "timeseries": timeseries,
            "in_sample": is_summary,
            "out_of_sample": oos_summary,
            "oos_diagnostics": {
                "is_sharpe": is_sharpe,
                "oos_sharpe": oos_sharpe,
                "sharpe_retention_ratio": _safe_float(sharpe_retention),
                "is_alpha_ann": is_summary["attribution_net"]["alpha_ann"],
                "oos_alpha_ann": oos_summary["attribution_net"]["alpha_ann"],
                "is_alpha_tstat": is_summary["attribution_net"]["alpha_tstat"],
                "oos_alpha_tstat": oos_summary["attribution_net"]["alpha_tstat"],
            },
            "walk_forward": walk_forward,
            "stress_regimes": stress_results,
            "pod_details": pod_details,
        }

    def run_comparison_payload(self, cfg: BacktestRequestConfig) -> dict[str, Any]:
        """Run all 4 core strategies + Equal-Risk Pod Blend under identical constraints for side-by-side comparison."""
        borrow_df = compute_causal_borrow_tiers(
            self.panel,
            cfg.execution,
            precomputed_masks=(self._htb_mask, self._warm_mask),
        )
        sleeves: dict[str, BacktestResult] = {
            sid: self._run_single_cached(sid, cfg, borrow_df) for sid in CORE_SLEEVE_IDS
        }
        pod = build_equal_risk_pod_blend(sleeves, exec_cfg=cfg.execution)
        all_results = {**sleeves, "pod_blend": pod}

        rows: list[dict[str, Any]] = []
        eq_series: dict[str, pd.Series] = {}
        for sid, res in all_results.items():
            # Apply stress window slice if set
            r_use = res
            if cfg.stress_window == "blind_oos":
                oos_start = (pd.Timestamp(cfg.is_oos_split_date) + pd.Timedelta(days=1)).strftime("%Y-%m-%d")
                r_use = self._slice_result(res, oos_start, None)
            elif cfg.stress_window and cfg.stress_window in STRESS_WINDOWS:
                sw = STRESS_WINDOWS[cfg.stress_window]
                r_use = self._slice_result(res, sw["start"], sw["end"])

            summ = self._summarize_period(r_use)
            eq_net, _ = compute_equity_and_drawdown(r_use.net_ret)
            eq_series[sid] = eq_net
            rows.append(
                {
                    "strategy_id": sid,
                    "name": STRATEGY_CATALOG[sid]["name"],
                    "short_name": STRATEGY_CATALOG[sid]["short_name"],
                    "category": STRATEGY_CATALOG[sid]["category"],
                    "gross_cagr": summ["gross"]["cagr"],
                    "net_cagr": summ["net"]["cagr"],
                    "ann_vol": summ["net"]["ann_vol"],
                    "gross_sharpe": summ["gross"]["sharpe"],
                    "net_sharpe": summ["net"]["sharpe"],
                    "sortino": summ["net"]["sortino"],
                    "max_drawdown": summ["net"]["max_drawdown"],
                    "calmar": summ["net"]["calmar"],
                    "ann_turnover": summ["net"]["ann_turnover"],
                    "realized_beta": summ["net"]["realized_beta_spy"],
                    "alpha_ann": summ["attribution_net"]["alpha_ann"],
                    "alpha_tstat": summ["attribution_net"]["alpha_tstat"],
                    "alpha_sig": summ["attribution_net"]["alpha_sig"],
                    "total_cost_ann": summ["cost_drag"]["total_cost_ann"],
                }
            )

        # Correlation matrix across the 4 individual sleeves + pod_blend
        ordered_ids = CORE_SLEEVE_IDS + ["pod_blend"]
        net_df = pd.DataFrame({sid: all_results[sid].net_ret for sid in ordered_ids})
        corr = net_df.corr().fillna(0.0)

        # Combined equity curve timeseries downsampled weekly (~5x smaller JSON payload for web/Vercel)
        # while all risk metrics, attribution regressions, and correlations above use exact daily series.
        ref_dates = eq_series["pod_blend"].index
        spy_eq, _ = compute_equity_and_drawdown(self.panel.spy_ret.reindex(ref_dates).fillna(0.0))
        ref_strs = ref_dates.strftime("%Y-%m-%d").tolist()
        spy_arr = spy_eq.to_numpy(dtype=np.float64)
        eq_cols = {sid: eq_series[sid].to_numpy(dtype=np.float64) for sid in ordered_ids}
        n_pts = len(ref_strs)
        if n_pts > 400:
            sample_idx = list(range(0, n_pts, 5))
            if sample_idx[-1] != n_pts - 1:
                sample_idx.append(n_pts - 1)
        else:
            sample_idx = list(range(n_pts))

        curves = [
            {
                "date": ref_strs[i],
                "spy": round(float(spy_arr[i]), 5),
                **{sid: round(float(eq_cols[sid][i]), 5) for sid in ordered_ids},
            }
            for i in sample_idx
        ]

        avg_pod_weights = (
            {k: round(float(v) * 100.0, 2) for k, v in pod.sleeve_weights.mean().to_dict().items()}
            if pod.sleeve_weights is not None
            else {}
        )

        return {
            "strategies": rows,
            "correlation_matrix": {
                r: {c: round(float(corr.loc[r, c]), 3) for c in ordered_ids}
                for r in ordered_ids
            },
            "ordered_ids": ordered_ids,
            "equity_curves": curves,
            "pod_avg_weights": avg_pod_weights,
        }
