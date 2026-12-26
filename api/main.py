"""Thin FastAPI serving layer cleanly decoupled from quant_core research logic."""

from __future__ import annotations

import threading
import time
from contextlib import asynccontextmanager
from pathlib import Path
from typing import Any, Literal

from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field

from quant_core.data.store import MarketPanel, get_data_integrity_summary, load_market_panel
from quant_core.execution.simulator import ExecutionConfig, ExecutionMode
from quant_core.portfolio.constructor import PortfolioConfig, RebalanceFreq, WeightingMode
from quant_core.signals.strategies import STRATEGY_CATALOG
from quant_core.validation.runner import (
    STRESS_WINDOWS,
    BacktestRequestConfig,
    QuantResearchEngine,
)


class AppState:
    panel: MarketPanel | None = None
    engine: QuantResearchEngine | None = None
    integrity_cache: dict[str, Any] | None = None
    load_seconds: float = 0.0
    backtest_response_cache: dict[str, dict[str, Any]] = {}
    compare_response_cache: dict[str, dict[str, Any]] = {}


state = AppState()
_init_lock = threading.Lock()


def _ensure_loaded() -> QuantResearchEngine:
    """Thread-safe lazy loader so both ASGI lifespan servers and serverless cold starts work cleanly."""
    if state.engine is not None and state.panel is not None:
        return state.engine
    with _init_lock:
        if state.engine is None or state.panel is None:
            t0 = time.perf_counter()
            panel = load_market_panel()
            engine = QuantResearchEngine(panel)
            state.panel = panel
            state.engine = engine
            state.integrity_cache = get_data_integrity_summary(panel)
            state.load_seconds = round(time.perf_counter() - t0, 3)
    assert state.engine is not None
    return state.engine


@asynccontextmanager
async def lifespan(_app: FastAPI):
    _ensure_loaded()
    yield


app = FastAPI(
    title="Orthogon — Market-Neutral L/S Equity Backtester & Factor Risk Engine",
    version="1.0.0",
    lifespan=lifespan,
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


class BacktestRequestSchema(BaseModel):
    strategy_id: Literal[
        "momentum_12_1",
        "reversal_st",
        "low_vol_idio",
        "quality_pit",
        "pod_blend",
    ] = "momentum_12_1"
    rebalance_freq: RebalanceFreq = "monthly"
    quantile: float = Field(default=0.10, ge=0.05, le=0.35)
    weighting: WeightingMode = "equal"
    sector_neutral: bool = False
    beta_neutral: bool = False
    max_single_weight: float = Field(default=0.05, ge=0.01, le=0.20)
    target_gross_leverage: float = Field(default=2.0, ge=0.5, le=4.0)
    vol_targeting: bool = False
    target_vol_ann: float = Field(default=0.10, ge=0.03, le=0.30)
    max_gross_leverage: float = Field(default=3.0, ge=1.0, le=5.0)
    execution_mode: ExecutionMode = "t1_close"
    slippage_bps: float = Field(default=5.0, ge=0.0, le=100.0)
    borrow_gc_bps: float = Field(default=25.0, ge=0.0, le=500.0)
    borrow_warm_bps: float = Field(default=100.0, ge=0.0, le=1000.0)
    borrow_htb_bps: float = Field(default=300.0, ge=0.0, le=2000.0)
    circuit_breaker: bool = False
    cb_trigger_dd: float = Field(default=0.10, ge=0.02, le=0.50)
    cb_recover_dd: float = Field(default=0.05, ge=0.00, le=0.45)
    cb_leverage_mult: float = Field(default=0.50, ge=0.10, le=0.95)
    reversal_window: int = Field(default=5, ge=1, le=21)
    momentum_vol_scale: bool = False
    min_dollar_volume: float = Field(default=5_000_000.0, ge=0.0)
    start_date: str = "2015-01-02"
    end_date: str | None = None
    is_oos_split_date: str = "2021-12-31"
    stress_window: str | None = None


def _to_engine_config(req: BacktestRequestSchema) -> BacktestRequestConfig:
    port_cfg = PortfolioConfig(
        quantile=req.quantile,
        weighting=req.weighting,
        rebalance_freq=req.rebalance_freq,
        sector_neutral=req.sector_neutral,
        beta_neutral=req.beta_neutral,
        max_single_weight=req.max_single_weight,
        target_gross_leverage=req.target_gross_leverage,
        vol_targeting=req.vol_targeting,
        target_vol_ann=req.target_vol_ann,
        max_gross_leverage=req.max_gross_leverage,
    )
    exec_cfg = ExecutionConfig(
        execution_mode=req.execution_mode,
        slippage_bps=req.slippage_bps,
        borrow_gc_bps=req.borrow_gc_bps,
        borrow_warm_bps=req.borrow_warm_bps,
        borrow_htb_bps=req.borrow_htb_bps,
        circuit_breaker=req.circuit_breaker,
        cb_trigger_dd=req.cb_trigger_dd,
        cb_recover_dd=min(req.cb_recover_dd, req.cb_trigger_dd * 0.95),
        cb_leverage_mult=req.cb_leverage_mult,
        start_date=req.start_date,
        end_date=req.end_date,
    )
    return BacktestRequestConfig(
        strategy_id=req.strategy_id,
        portfolio=port_cfg,
        execution=exec_cfg,
        reversal_window=req.reversal_window,
        momentum_vol_scale=req.momentum_vol_scale,
        min_dollar_volume=req.min_dollar_volume,
        is_oos_split_date=req.is_oos_split_date,
        stress_window=req.stress_window,
    )


def _require_engine() -> QuantResearchEngine:
    try:
        return _ensure_loaded()
    except FileNotFoundError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc


@app.get("/api/health")
def health() -> dict[str, Any]:
    _require_engine()
    assert state.panel is not None
    active_tickers = int(state.panel.metadata["has_price_data"].sum()) if "has_price_data" in state.panel.metadata.columns else int(len(state.panel.tickers))
    return {
        "status": "ok",
        "load_seconds": state.load_seconds,
        "trading_days": int(len(state.panel.dates)),
        "tickers": active_tickers,
        "panel_tickers": int(len(state.panel.tickers)),
        "date_start": state.panel.dates.min().strftime("%Y-%m-%d"),
        "date_end": state.panel.dates.max().strftime("%Y-%m-%d"),
        "sec_filings": int(len(state.panel.fundamentals_pit)),
    }


@app.get("/api/strategies")
def list_strategies() -> dict[str, Any]:
    return {
        "strategies": list(STRATEGY_CATALOG.values()),
        "stress_windows": [
            {"id": None, "label": "Full Period", "note": "Entire backtest window"},
            *STRESS_WINDOWS.values(),
            {"id": "blind_oos", "label": "Blind OOS Only", "note": "Strictly after IS/OOS cutoff date"},
        ],
    }


@app.get("/api/data-integrity")
def data_integrity() -> dict[str, Any]:
    _require_engine()
    assert state.integrity_cache is not None
    return state.integrity_cache


@app.post("/api/backtest")
def run_backtest(req: BacktestRequestSchema) -> dict[str, Any]:
    engine = _require_engine()
    t0 = time.perf_counter()
    cache_key = req.model_dump_json()
    cached = state.backtest_response_cache.get(cache_key)
    if cached is not None:
        return {**cached, "runtime_ms": round((time.perf_counter() - t0) * 1000.0, 1)}
    cfg = _to_engine_config(req)
    payload = engine.run_backtest_payload(cfg)
    payload["runtime_ms"] = round((time.perf_counter() - t0) * 1000.0, 1)
    if len(state.backtest_response_cache) >= 32:
        state.backtest_response_cache.pop(next(iter(state.backtest_response_cache)))
    state.backtest_response_cache[cache_key] = payload
    return payload


@app.post("/api/compare")
def compare_strategies(req: BacktestRequestSchema) -> dict[str, Any]:
    engine = _require_engine()
    t0 = time.perf_counter()
    cache_key = req.model_dump_json()
    cached = state.compare_response_cache.get(cache_key)
    if cached is not None:
        return {**cached, "runtime_ms": round((time.perf_counter() - t0) * 1000.0, 1)}
    cfg = _to_engine_config(req)
    payload = engine.run_comparison_payload(cfg)
    payload["runtime_ms"] = round((time.perf_counter() - t0) * 1000.0, 1)
    if len(state.compare_response_cache) >= 16:
        state.compare_response_cache.pop(next(iter(state.compare_response_cache)))
    state.compare_response_cache[cache_key] = payload
    return payload


# Optionally serve built React static bundle when available
WEB_DIST = Path(__file__).resolve().parents[1] / "web" / "dist"
if WEB_DIST.exists():
    app.mount("/", StaticFiles(directory=str(WEB_DIST), html=True), name="static")
