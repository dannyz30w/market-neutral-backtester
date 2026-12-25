"""FastAPI endpoint integration tests (decoupled serving layer verification)."""

from __future__ import annotations

from fastapi.testclient import TestClient

from api.main import app, state
from quant_core.data.store import MarketPanel, get_data_integrity_summary
from quant_core.validation.runner import QuantResearchEngine


def test_api_endpoints_with_synthetic_panel(synthetic_panel: MarketPanel) -> None:
    """Verify all REST endpoints serialize valid, finite JSON payloads."""
    orig_panel, orig_engine, orig_int = state.panel, state.engine, state.integrity_cache
    orig_bt_cache, orig_cmp_cache = dict(state.backtest_response_cache), dict(state.compare_response_cache)
    try:
        state.panel = synthetic_panel
        state.engine = QuantResearchEngine(synthetic_panel)
        state.integrity_cache = get_data_integrity_summary(synthetic_panel)
        state.backtest_response_cache.clear()
        state.compare_response_cache.clear()

        client = TestClient(app)

        r_health = client.get("/api/health")
        assert r_health.status_code == 200
        assert r_health.json()["status"] == "ok"
        assert r_health.json()["tickers"] == 40

        r_strats = client.get("/api/strategies")
        assert r_strats.status_code == 200
        assert len(r_strats.json()["strategies"]) == 5

        r_int = client.get("/api/data-integrity")
        assert r_int.status_code == 200
        assert len(r_int.json()["methodology_disclosures"]) >= 4

        payload = {
            "strategy_id": "pod_blend",
            "rebalance_freq": "monthly",
            "quantile": 0.20,
            "sector_neutral": True,
            "beta_neutral": True,
            "vol_targeting": True,
            "circuit_breaker": True,
            "max_single_weight": 0.12,
            "min_dollar_volume": 0.0,
            "start_date": "2020-02-03",
            "is_oos_split_date": "2020-12-31",
        }
        r_bt = client.post("/api/backtest", json=payload)
        assert r_bt.status_code == 200
        bt = r_bt.json()
        assert bt["strategy"]["id"] == "pod_blend"
        assert len(bt["timeseries"]) > 100
        assert "alpha_ann" in bt["summary"]["attribution_net"]
        assert bt["pod_details"] is not None

        r_cmp = client.post("/api/compare", json=payload)
        assert r_cmp.status_code == 200
        cmp_data = r_cmp.json()
        assert len(cmp_data["strategies"]) == 5
        assert len(cmp_data["equity_curves"]) > 40
    finally:
        state.panel, state.engine, state.integrity_cache = orig_panel, orig_engine, orig_int
        state.backtest_response_cache = orig_bt_cache
        state.compare_response_cache = orig_cmp_cache
