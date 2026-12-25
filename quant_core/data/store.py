"""In-memory MarketPanel loader backed by local DuckDB / Parquet data store.

Loads aligned T x N matrices once into memory so full 10+ year cross-sectional
backtests run in sub-second latency while preserving strict point-in-time invariants.
"""

from __future__ import annotations

from dataclasses import dataclass
from pathlib import Path
from typing import Any

import numpy as np
import pandas as pd

try:
    import duckdb
except ImportError:
    duckdb = None  # Optional in lean serverless deployments; falls back cleanly to PyArrow Parquet

from quant_core.data.config import CURATED_DIR, DUCKDB_PATH


@dataclass
class MarketPanel:
    """Aligned T x N market data container for vectorized causal backtesting."""

    dates: pd.DatetimeIndex
    tickers: list[str]
    close: pd.DataFrame
    adj_close: pd.DataFrame
    adj_open: pd.DataFrame
    volume: pd.DataFrame
    dollar_volume: pd.DataFrame
    ret_cc: pd.DataFrame
    ret_ov: pd.DataFrame
    ret_intra: pd.DataFrame
    in_universe: pd.DataFrame  # bool (T x N), strictly PIT S&P 500 membership
    spy_ret: pd.Series
    spy_close: pd.Series
    factors_ff: pd.DataFrame  # indexed by date: mkt_rf, smb, hml, rmw, cma, mom, rf
    sectors: pd.Series  # indexed by ticker -> canonical GICS sector
    metadata: pd.DataFrame
    fundamentals_pit: pd.DataFrame  # raw PIT SEC filings with explicit filed_date
    coverage_audit: pd.DataFrame

    def clone_with_post_cutoff_mutation(
        self,
        cutoff_date: str | pd.Timestamp,
        seed: int = 42,
    ) -> "MarketPanel":
        """Create an adversarial clone where EVERY data point strictly after cutoff_date
        (prices, returns, volumes, SPY, factors, AND SEC filings with filed_date > cutoff_date)
        is wildly mutated.

        Used by the mandatory automated look-ahead bias test: any zero-leakage strategy
        must produce bit-for-bit identical weights and returns up through cutoff_date.
        """
        rng = np.random.default_rng(seed)
        cutoff = pd.Timestamp(cutoff_date)
        after_mask = self.dates > cutoff
        n_after = int(after_mask.sum())
        n_assets = len(self.tickers)

        def _shock_df(df: pd.DataFrame, mode: str) -> pd.DataFrame:
            out = df.copy()
            if n_after == 0:
                return out
            if mode == "price":
                mult = rng.uniform(0.1, 10.0, size=(n_after, n_assets))
                out.loc[after_mask] = out.loc[after_mask].to_numpy() * mult
            elif mode == "ret":
                noise = rng.normal(0.0, 0.35, size=(n_after, n_assets))
                out.loc[after_mask] = np.where(np.isfinite(out.loc[after_mask].to_numpy()), noise, np.nan)
            elif mode == "vol":
                mult = rng.uniform(0.05, 25.0, size=(n_after, n_assets))
                out.loc[after_mask] = out.loc[after_mask].to_numpy() * mult
            return out

        spy_ret_m = self.spy_ret.copy()
        spy_close_m = self.spy_close.copy()
        if n_after > 0:
            spy_ret_m.loc[after_mask] = rng.normal(0.0, 0.25, size=n_after)
            spy_close_m.loc[after_mask] = spy_close_m.loc[after_mask] * rng.uniform(0.2, 5.0, size=n_after)

        ff_m = self.factors_ff.copy()
        ff_after = ff_m.index > cutoff
        if ff_after.any():
            ff_m.loc[ff_after] = rng.normal(0.0, 0.2, size=(int(ff_after.sum()), ff_m.shape[1]))

        # Mutate SEC filings strictly filed after cutoff_date, AND inject adversarial restatements
        # filed on cutoff + 1 day for older fiscal periods (end_date < cutoff) to test restatement isolation!
        fund_m = self.fundamentals_pit.copy()
        if not fund_m.empty:
            f_after = fund_m["filed_date"] > cutoff
            if f_after.any():
                fund_m.loc[f_after, "gross_profitability"] = rng.uniform(-4.0, 4.0, size=int(f_after.sum()))
                fund_m.loc[f_after, "operating_roa"] = rng.uniform(-4.0, 4.0, size=int(f_after.sum()))

            # Inject bogus post-cutoff restatements targeting historical end_dates strictly before cutoff
            pre_sample = fund_m[fund_m["filed_date"] <= cutoff].groupby("ticker").tail(1).copy()
            if not pre_sample.empty:
                pre_sample["filed_date"] = cutoff + pd.Timedelta(days=1)
                pre_sample["form"] = "10-K/A"
                pre_sample["gross_profitability"] = 4.99
                pre_sample["operating_roa"] = 4.99
                fund_m = pd.concat([fund_m, pre_sample], ignore_index=True)

        # Also flip universe membership strictly after cutoff
        uni_m = self.in_universe.copy()
        if n_after > 0:
            uni_m.loc[after_mask] = rng.random(size=(n_after, n_assets)) > 0.5

        return MarketPanel(
            dates=self.dates.copy(),
            tickers=list(self.tickers),
            close=_shock_df(self.close, "price"),
            adj_close=_shock_df(self.adj_close, "price"),
            adj_open=_shock_df(self.adj_open, "price"),
            volume=_shock_df(self.volume, "vol"),
            dollar_volume=_shock_df(self.dollar_volume, "vol"),
            ret_cc=_shock_df(self.ret_cc, "ret"),
            ret_ov=_shock_df(self.ret_ov, "ret"),
            ret_intra=_shock_df(self.ret_intra, "ret"),
            in_universe=uni_m,
            spy_ret=spy_ret_m,
            spy_close=spy_close_m,
            factors_ff=ff_m,
            sectors=self.sectors.copy(),
            metadata=self.metadata.copy(),
            fundamentals_pit=fund_m,
            coverage_audit=self.coverage_audit.copy(),
        )


def load_market_panel(curated_dir: Path | None = None) -> MarketPanel:
    """Load the curated DuckDB/Parquet dataset into aligned in-memory T x N matrices."""
    cdir = curated_dir or CURATED_DIR
    db_path = cdir / "market_data.duckdb"
    if not (cdir / "prices.parquet").exists():
        raise FileNotFoundError(
            f"Curated data not found in {cdir}. Run `python -m quant_core.data.ingest` first."
        )

    if duckdb is not None and db_path.exists():
        con = duckdb.connect(str(db_path), read_only=True)
        try:
            df_prices = con.execute("SELECT * FROM prices").df()
            df_spy = con.execute("SELECT * FROM spy_benchmark ORDER BY date").df()
            df_const = con.execute("SELECT * FROM constituents").df()
            df_meta = con.execute("SELECT * FROM metadata").df()
            df_ff = con.execute("SELECT * FROM factors_ff ORDER BY date").df()
            df_fund = con.execute("SELECT * FROM fundamentals_pit").df()
            df_cov = con.execute("SELECT * FROM coverage_audit ORDER BY date").df()
        finally:
            con.close()
    else:
        df_prices = pd.read_parquet(cdir / "prices.parquet")
        df_spy = pd.read_parquet(cdir / "spy_benchmark.parquet").sort_values("date")
        df_const = pd.read_parquet(cdir / "constituents.parquet")
        df_meta = pd.read_parquet(cdir / "metadata.parquet")
        df_ff = pd.read_parquet(cdir / "factors_ff.parquet").sort_values("date")
        df_fund = pd.read_parquet(cdir / "fundamentals_pit.parquet")
        df_cov = pd.read_parquet(cdir / "coverage_audit.parquet").sort_values("date")

    # Normalize timestamps & ticker string type
    for frame in (df_prices, df_spy, df_const, df_ff, df_cov):
        frame["date"] = pd.to_datetime(frame["date"])
    df_prices["ticker"] = df_prices["ticker"].astype(str)
    if not df_fund.empty:
        df_fund["filed_date"] = pd.to_datetime(df_fund["filed_date"])
        df_fund["end_date"] = pd.to_datetime(df_fund["end_date"])

    # If loaded from compact prices.parquet (6 canonical columns), derive dollar_volume & exact returns
    if "ret_cc" not in df_prices.columns or "dollar_volume" not in df_prices.columns:
        df_prices = df_prices.sort_values(["ticker", "date"]).reset_index(drop=True)
        df_prices["dollar_volume"] = df_prices["close"] * df_prices["volume"]
        prev_adj = df_prices.groupby("ticker", sort=False)["adj_close"].shift(1)
        df_prices["ret_cc"] = (df_prices["adj_close"] / prev_adj) - 1.0
        df_prices["ret_ov"] = (df_prices["adj_open"] / prev_adj) - 1.0
        df_prices["ret_intra"] = (df_prices["adj_close"] / df_prices["adj_open"]) - 1.0
        bad_tick = (
            (df_prices["ret_cc"].abs() > 3.0)
            | (df_prices["ret_ov"].abs() > 3.0)
            | (df_prices["ret_intra"].abs() > 3.0)
        )
        if bad_tick.any():
            df_prices.loc[bad_tick, ["ret_cc", "ret_ov", "ret_intra"]] = np.nan

    dates = pd.DatetimeIndex(df_spy["date"].sort_values().unique())
    tickers = sorted(df_prices["ticker"].unique().tolist())

    def _pivot(col: str) -> pd.DataFrame:
        p = df_prices.pivot(index="date", columns="ticker", values=col)
        return p.reindex(index=dates, columns=tickers).astype(np.float64)

    close = _pivot("close")
    adj_close = _pivot("adj_close")
    adj_open = _pivot("adj_open")
    volume = _pivot("volume")
    dollar_volume = _pivot("dollar_volume")
    ret_cc = _pivot("ret_cc")
    ret_ov = _pivot("ret_ov")
    ret_intra = _pivot("ret_intra")

    # Strictly point-in-time historical S&P 500 membership boolean matrix
    df_const_active = df_const[df_const["ticker"].isin(tickers)].assign(flag=True)
    in_universe = (
        df_const_active.pivot_table(index="date", columns="ticker", values="flag", aggfunc="max", fill_value=False)
        .reindex(index=dates, columns=tickers, fill_value=False)
        .astype(bool)
    )

    spy_indexed = df_spy.set_index("date").reindex(dates)
    spy_ret = spy_indexed["ret_cc"].astype(np.float64)
    spy_close = spy_indexed["adj_close"].astype(np.float64)

    factors_ff = df_ff.set_index("date").sort_index()
    sectors = df_meta.set_index("ticker")["gics_sector"].reindex(tickers).fillna("Unknown")

    return MarketPanel(
        dates=dates,
        tickers=tickers,
        close=close,
        adj_close=adj_close,
        adj_open=adj_open,
        volume=volume,
        dollar_volume=dollar_volume,
        ret_cc=ret_cc,
        ret_ov=ret_ov,
        ret_intra=ret_intra,
        in_universe=in_universe,
        spy_ret=spy_ret,
        spy_close=spy_close,
        factors_ff=factors_ff,
        sectors=sectors,
        metadata=df_meta,
        fundamentals_pit=df_fund,
        coverage_audit=df_cov,
    )


def get_data_integrity_summary(panel: MarketPanel) -> dict[str, Any]:
    """Build transparent data-integrity & survivorship bias audit payload for UI and CLI."""
    cov = panel.coverage_audit.copy()
    meta = panel.metadata.copy()
    fund = panel.fundamentals_pit.copy()

    delisted_gaps = meta[meta["is_delisted_gap"]].sort_values("ticker")
    sample_gaps = [
        {"ticker": str(r.ticker), "company_name": str(r.company_name)}
        for r in delisted_gaps.head(40).itertuples(index=False)
    ]

    # Sample coverage series weekly to keep JSON payload lean
    cov_weekly = cov.iloc[::5] if len(cov) > 250 else cov
    coverage_series = [
        {
            "date": d.strftime("%Y-%m-%d"),
            "constituents": int(c),
            "price_covered": int(p),
            "fundamental_covered": int(f),
            "coverage_pct": round(float(pct) * 100.0, 2) if pd.notna(pct) else 0.0,
            "fundamental_coverage_pct": round(float(fpct) * 100.0, 2) if pd.notna(fpct) else 0.0,
        }
        for d, c, p, f, pct, fpct in zip(
            cov_weekly["date"],
            cov_weekly["sp500_constituent_count"],
            cov_weekly["price_covered_count"],
            cov_weekly["fundamental_covered_count"],
            cov_weekly["coverage_pct"],
            cov_weekly["fundamental_coverage_pct"],
        )
    ]

    # Filing lag histogram (days between fiscal period end and SEC filing publication date)
    lag_hist: list[dict[str, Any]] = []
    median_lag = 0.0
    p90_lag = 0.0
    if not fund.empty and "filing_lag_days" in fund.columns:
        lags = fund["filing_lag_days"].dropna()
        lags = lags[(lags >= 0) & (lags <= 180)]
        if not lags.empty:
            median_lag = float(lags.median())
            p90_lag = float(lags.quantile(0.90))
            bins = [0, 20, 30, 40, 50, 60, 75, 90, 120, 180]
            counts, edges = np.histogram(lags.to_numpy(), bins=bins)
            for cnt, lo, hi in zip(counts, edges[:-1], edges[1:]):
                lag_hist.append({"bucket": f"{int(lo)}-{int(hi)}d", "count": int(cnt)})

    sector_counts = (
        panel.sectors.value_counts().sort_index().to_dict()
    )

    return {
        "date_range": {
            "start": panel.dates.min().strftime("%Y-%m-%d"),
            "end": panel.dates.max().strftime("%Y-%m-%d"),
            "trading_days": int(len(panel.dates)),
        },
        "factor_range": {
            "start": panel.factors_ff.index.min().strftime("%Y-%m-%d"),
            "end": panel.factors_ff.index.max().strftime("%Y-%m-%d"),
            "trading_days": int(len(panel.factors_ff)),
        },
        "universe_stats": {
            "total_historical_constituents": int(len(meta)),
            "tickers_with_price_history": int(meta["has_price_data"].sum()),
            "delisted_price_gaps": int(meta["is_delisted_gap"].sum()),
            "tickers_with_sec_fundamentals": int(fund["ticker"].nunique()) if not fund.empty else 0,
            "total_sec_pit_filings": int(len(fund)),
            "start_coverage_pct": round(float(cov["coverage_pct"].iloc[0]) * 100.0, 2),
            "end_coverage_pct": round(float(cov["coverage_pct"].iloc[-1]) * 100.0, 2),
            "mean_coverage_pct": round(float(cov["coverage_pct"].mean()) * 100.0, 2),
            "median_sec_filing_lag_days": round(median_lag, 1),
            "p90_sec_filing_lag_days": round(p90_lag, 1),
        },
        "coverage_series": coverage_series,
        "filing_lag_histogram": lag_hist,
        "sector_breakdown": {str(k): int(v) for k, v in sector_counts.items()},
        "delisted_gaps_sample": sample_gaps,
        "methodology_disclosures": [
            {
                "title": "Reconstitution / Index-Inclusion Look-Ahead Bias (Eliminated)",
                "severity": "mitigated",
                "detail": (
                    "Universe membership uses daily expanded historical S&P 500 snapshots (fja05680/sp500). "
                    "A stock only enters the tradable set on its true historical S&P 500 inclusion date "
                    "(e.g., TSLA post-Dec 2020, SMCI post-Mar 2024) and exits upon removal."
                ),
            },
            {
                "title": "Residual Delisting Survivorship Bias (Explicitly Quantified)",
                "severity": "caveat",
                "detail": (
                    "Free Yahoo Finance feeds drop historical price series for many acquired, merged, or bankrupt "
                    "constituents (e.g., SIVB, FRC, TWTR, ATVI, CELG). Pure entity renames (e.g., FB->META, ANTM->ELV) "
                    "are mapped cleanly; true delisted gaps are tracked in the coverage chart above. Directionally, "
                    "missing bankruptcies tend to understate short-leg alpha in Momentum/Quality and overstate "
                    "long-leg rebounds in Mean Reversion."
                ),
            },
            {
                "title": "SEC EDGAR Point-in-Time Filing Alignment (Zero Period-End Leakage)",
                "severity": "mitigated",
                "detail": (
                    "Every SEC XBRL fundamental fact (Gross Profit, Operating Income, Total Assets) is indexed strictly "
                    "by its SEC publication date (filed_date), never fiscal period end (end_date), with a median "
                    f"reporting lag of {median_lag:.0f} days. Restatements filed after date t are invisible on or before t."
                ),
            },
            {
                "title": "GICS Sector Snapshot & Borrow Cost Modeling",
                "severity": "caveat",
                "detail": (
                    "Free feeds provide current GICS sector tags rather than historical GICS reclassifications "
                    "(e.g., 2018 Communication Services split). Short borrow fees use a strictly causal trailing "
                    "ADV/volatility tier model (GC / Warm / HTB) rather than proprietary prime-brokerage locate tapes."
                ),
            },
            {
                "title": "Self-Financing Dollar-Neutral Excess Return Accounting",
                "severity": "info",
                "detail": (
                    "Because net dollar exposure sums to zero (sum(w)=0), the long/short spread return is inherently "
                    "a zero-net-investment excess return over cash. Sharpe ratios and Fama-French regressions use the "
                    "spread return directly without double-subtracting the risk-free rate RF."
                ),
            },
        ],
    }
