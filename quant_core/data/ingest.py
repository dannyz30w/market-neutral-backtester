"""Point-in-time historical data ingestion into local Parquet + DuckDB store.

Run via:
    python -m quant_core.data.ingest
    python -m quant_core.data.ingest --refresh
"""

from __future__ import annotations

import argparse
import gzip
import io
import json
import logging
import time
import zipfile
from concurrent.futures import ThreadPoolExecutor, as_completed
from pathlib import Path
from typing import Any

import duckdb
import numpy as np
import pandas as pd
import requests
import yfinance as yf

from quant_core.data.config import (
    CURATED_DIR,
    DATA_START_DATE,
    DUCKDB_PATH,
    FF5_DAILY_ZIP_URL,
    FF_MOM_DAILY_ZIP_URL,
    RAW_DIR,
    SEC_COMPANYFACTS_URL,
    SEC_RAW_DIR,
    SEC_TICKERS_URL,
    SEC_USER_AGENT,
    SP500_CURRENT_URL,
    SP500_HISTORICAL_URL,
    SP500_INTERVALS_URL,
    normalize_sector,
    normalize_ticker,
)

logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s | %(levelname)s | %(message)s",
    datefmt="%H:%M:%S",
)
logger = logging.getLogger("quant_core.ingest")


def _download_bytes(url: str, dest: Path, headers: dict[str, str] | None = None, refresh: bool = False) -> bytes:
    """Download URL to local cache if absent or refresh=True."""
    dest.parent.mkdir(parents=True, exist_ok=True)
    if dest.exists() and not refresh:
        return dest.read_bytes()
    resp = requests.get(url, headers=headers or {"User-Agent": SEC_USER_AGENT}, timeout=60)
    resp.raise_for_status()
    dest.write_bytes(resp.content)
    return resp.content


# ---------------------------------------------------------------------------
# Stage 1: Kenneth French Official Daily Factor Feeds (FF5 + Momentum)
# ---------------------------------------------------------------------------
def _parse_ken_french_daily_csv(raw_zip_bytes: bytes, expected_cols: list[str]) -> pd.DataFrame:
    """Robustly parse Kenneth French daily CSV inside a downloaded ZIP."""
    with zipfile.ZipFile(io.BytesIO(raw_zip_bytes)) as zf:
        csv_name = [n for n in zf.namelist() if n.lower().endswith(".csv")][0]
        raw_text = zf.read(csv_name).decode("latin-1")

    lines = raw_text.splitlines()
    data_rows: list[list[str]] = []
    for line in lines:
        stripped = line.strip()
        if not stripped:
            continue
        parts = [p.strip() for p in stripped.split(",")]
        # Daily dates are exact 8-digit YYYYMMDD integers
        if len(parts) >= len(expected_cols) + 1 and len(parts[0]) == 8 and parts[0].isdigit():
            data_rows.append(parts[: len(expected_cols) + 1])

    df = pd.DataFrame(data_rows, columns=["date"] + expected_cols)
    df["date"] = pd.to_datetime(df["date"], format="%Y%m%d")
    for col in expected_cols:
        vals = pd.to_numeric(df[col], errors="coerce")
        # Ken French uses -99.99 / -999 as missing sentinels
        vals = vals.mask(vals <= -99.0, np.nan)
        df[col] = vals / 100.0  # Convert percentage points to decimal daily returns
    return df.drop_duplicates(subset=["date"]).sort_values("date").reset_index(drop=True)


def ingest_ff_factors(refresh: bool = False) -> pd.DataFrame:
    logger.info("Stage 1: Fetching official Kenneth French daily 5-Factor + Momentum feeds...")
    ff5_bytes = _download_bytes(FF5_DAILY_ZIP_URL, RAW_DIR / "ff5_daily.zip", refresh=refresh)
    mom_bytes = _download_bytes(FF_MOM_DAILY_ZIP_URL, RAW_DIR / "ff_mom_daily.zip", refresh=refresh)

    df_ff5 = _parse_ken_french_daily_csv(ff5_bytes, ["mkt_rf", "smb", "hml", "rmw", "cma", "rf"])
    df_mom = _parse_ken_french_daily_csv(mom_bytes, ["mom"])

    df = pd.merge(df_ff5, df_mom, on="date", how="inner")
    df = df[df["date"] >= pd.Timestamp(DATA_START_DATE)].sort_values("date").reset_index(drop=True)
    CURATED_DIR.mkdir(parents=True, exist_ok=True)
    df.to_parquet(CURATED_DIR / "factors_ff.parquet", index=False)
    logger.info(
        "  Saved factors_ff.parquet: %d daily rows (%s to %s)",
        len(df),
        df["date"].min().date(),
        df["date"].max().date(),
    )
    return df


# ---------------------------------------------------------------------------
# Stage 2: Historical S&P 500 Constituent Snapshots (fja05680/sp500)
# ---------------------------------------------------------------------------
def ingest_sp500_raw(refresh: bool = False) -> tuple[pd.DataFrame, pd.DataFrame, pd.DataFrame]:
    logger.info("Stage 2: Fetching historical S&P 500 constituent snapshots (fja05680/sp500)...")
    hist_bytes = _download_bytes(SP500_HISTORICAL_URL, RAW_DIR / "sp500_historical.csv", refresh=refresh)
    int_bytes = _download_bytes(SP500_INTERVALS_URL, RAW_DIR / "sp500_intervals.csv", refresh=refresh)
    curr_bytes = _download_bytes(SP500_CURRENT_URL, RAW_DIR / "sp500_current.csv", refresh=refresh)

    df_hist = pd.read_csv(io.BytesIO(hist_bytes))
    df_hist["date"] = pd.to_datetime(df_hist["date"])
    df_hist = df_hist.sort_values("date").reset_index(drop=True)

    df_intervals = pd.read_csv(io.BytesIO(int_bytes))
    df_current = pd.read_csv(io.BytesIO(curr_bytes))
    logger.info(
        "  Loaded %d historical change snapshots (%s to %s), %d current constituents.",
        len(df_hist),
        df_hist["date"].min().date(),
        df_hist["date"].max().date(),
        len(df_current),
    )
    return df_hist, df_intervals, df_current


def expand_daily_constituents(
    df_hist: pd.DataFrame,
    trading_dates: pd.DatetimeIndex,
) -> tuple[pd.DataFrame, set[str], dict[str, set[str]]]:
    """Expand sparse S&P 500 change snapshots onto every NYSE trading day >= DATA_START_DATE.

    Strictly point-in-time: on trading day `t`, active constituents come from the latest
    snapshot date <= `t` (backward as-of alignment).
    """
    snap_dates = df_hist["date"].to_numpy(dtype="datetime64[ns]")
    snap_tickers_raw = df_hist["tickers"].tolist()

    # Pre-parse each snapshot into normalized canonical tickers
    parsed_snaps: list[list[str]] = []
    for tstr in snap_tickers_raw:
        if pd.isna(tstr):
            parsed_snaps.append([])
            continue
        raw_list = [x.strip() for x in str(tstr).split(",") if x.strip()]
        norm_set = sorted({normalize_ticker(x) for x in raw_list})
        parsed_snaps.append(norm_set)

    # Map each trading date to the latest snapshot index with snap_date <= t
    td_ns = trading_dates.to_numpy(dtype="datetime64[ns]")
    idx = np.searchsorted(snap_dates, td_ns, side="right") - 1
    idx = np.clip(idx, 0, len(parsed_snaps) - 1)

    rows_date: list[pd.Timestamp] = []
    rows_ticker: list[str] = []
    all_tickers: set[str] = set()
    date_to_tickers: dict[str, set[str]] = {}

    for t, snap_i in zip(trading_dates, idx):
        tlist = parsed_snaps[int(snap_i)]
        rows_date.extend([t] * len(tlist))
        rows_ticker.extend(tlist)
        all_tickers.update(tlist)
        date_to_tickers[t.strftime("%Y-%m-%d")] = set(tlist)

    df_const = pd.DataFrame({"date": rows_date, "ticker": rows_ticker})
    df_const.to_parquet(CURATED_DIR / "constituents.parquet", index=False)
    logger.info(
        "  Saved constituents.parquet: %d (date, ticker) pairs across %d unique historical tickers.",
        len(df_const),
        len(all_tickers),
    )
    return df_const, all_tickers, date_to_tickers


# ---------------------------------------------------------------------------
# Stage 3: Daily Prices & Volumes (yfinance, Cached Locally)
# ---------------------------------------------------------------------------
def _fetch_yf_batch(tickers: list[str], start_date: str) -> pd.DataFrame:
    """Download a batch of tickers via yfinance with auto_adjust=False (both raw Close and Adj Close)."""
    raw = yf.download(
        tickers=tickers,
        start=start_date,
        auto_adjust=False,
        actions=False,
        group_by="ticker",
        threads=True,
        progress=False,
    )
    if raw is None or raw.empty:
        return pd.DataFrame()

    frames: list[pd.DataFrame] = []
    if len(tickers) == 1 and not isinstance(raw.columns, pd.MultiIndex):
        sub = raw.copy()
        sub["ticker"] = tickers[0]
        sub["date"] = pd.to_datetime(sub.index).tz_localize(None)
        frames.append(sub)
    else:
        lvl0 = set(raw.columns.get_level_values(0))
        for tk in tickers:
            if tk not in lvl0:
                continue
            sub = raw[tk].copy()
            if sub.empty or "Adj Close" not in sub.columns:
                continue
            sub = sub.dropna(subset=["Close", "Adj Close"])
            if sub.empty:
                continue
            sub["ticker"] = tk
            sub["date"] = pd.to_datetime(sub.index).tz_localize(None)
            frames.append(sub)

    if not frames:
        return pd.DataFrame()
    out = pd.concat(frames, ignore_index=True)
    rename_cols = {
        "Open": "open",
        "High": "high",
        "Low": "low",
        "Close": "close",
        "Adj Close": "adj_close",
        "Volume": "volume",
    }
    out = out.rename(columns=rename_cols)
    keep = ["date", "ticker", "open", "high", "low", "close", "adj_close", "volume"]
    out = out[[c for c in keep if c in out.columns]].copy()
    return out


def ingest_spy_benchmark(refresh: bool = False) -> pd.DataFrame:
    spy_path = CURATED_DIR / "spy_benchmark.parquet"
    if spy_path.exists() and not refresh:
        df_spy = pd.read_parquet(spy_path)
        logger.info("Stage 3a: Loaded cached spy_benchmark.parquet (%d days).", len(df_spy))
        return df_spy

    logger.info("Stage 3a: Fetching SPY benchmark daily data from %s...", DATA_START_DATE)
    df_spy = _fetch_yf_batch(["SPY"], DATA_START_DATE)
    if df_spy.empty:
        raise RuntimeError("Failed to download SPY benchmark from yfinance.")
    df_spy = df_spy.sort_values("date").drop_duplicates(subset=["date"]).reset_index(drop=True)
    df_spy["ret_cc"] = df_spy["adj_close"].pct_change()
    df_spy.to_parquet(spy_path, index=False)
    logger.info(
        "  Saved spy_benchmark.parquet: %d trading days (%s to %s).",
        len(df_spy),
        df_spy["date"].min().date(),
        df_spy["date"].max().date(),
    )
    return df_spy


def ingest_equity_prices(
    tickers: list[str],
    trading_dates: pd.DatetimeIndex,
    refresh: bool = False,
    batch_size: int = 50,
) -> pd.DataFrame:
    prices_path = CURATED_DIR / "prices.parquet"
    if prices_path.exists() and not refresh:
        df_prices = pd.read_parquet(prices_path)
        logger.info(
            "Stage 3b: Loaded cached prices.parquet (%d rows, %d tickers).",
            len(df_prices),
            df_prices["ticker"].nunique(),
        )
        return df_prices

    logger.info(
        "Stage 3b: Downloading daily OHLCV for %d historical S&P 500 tickers in batches of %d...",
        len(tickers),
        batch_size,
    )
    sorted_tickers = sorted(tickers)
    chunks: list[pd.DataFrame] = []
    valid_dates = set(trading_dates)

    for i in range(0, len(sorted_tickers), batch_size):
        batch = sorted_tickers[i : i + batch_size]
        try:
            df_b = _fetch_yf_batch(batch, DATA_START_DATE)
            if not df_b.empty:
                chunks.append(df_b)
        except Exception as exc:
            logger.warning("  Batch %d-%d failed (%s); retrying individually...", i, i + len(batch), exc)
            for tk in batch:
                try:
                    df_single = _fetch_yf_batch([tk], DATA_START_DATE)
                    if not df_single.empty:
                        chunks.append(df_single)
                except Exception:
                    pass
        if (i // batch_size + 1) % 3 == 0 or i + batch_size >= len(sorted_tickers):
            logger.info("  Progress: %d / %d tickers queried", min(i + batch_size, len(sorted_tickers)), len(sorted_tickers))
        time.sleep(0.25)

    if not chunks:
        raise RuntimeError("No equity price data downloaded from yfinance.")

    df = pd.concat(chunks, ignore_index=True)
    df = df[df["date"].isin(valid_dates)].copy()
    df = df.drop_duplicates(subset=["date", "ticker"]).sort_values(["ticker", "date"]).reset_index(drop=True)

    # Filter out corrupted zero or negative prices
    for col in ["open", "high", "low", "close", "adj_close"]:
        df[col] = pd.to_numeric(df[col], errors="coerce")
    df["volume"] = pd.to_numeric(df["volume"], errors="coerce").fillna(0.0).clip(lower=0.0)
    df = df[(df["close"] > 0) & (df["adj_close"] > 0)].copy()

    # Exact total-return adjustment for Open so (1 + ret_ov) * (1 + ret_intra) == (1 + ret_cc)
    df["open"] = df["open"].where(df["open"] > 0, df["close"])
    adj_factor = df["adj_close"] / df["close"]
    df["adj_open"] = df["open"] * adj_factor
    df["dollar_volume"] = df["close"] * df["volume"]

    # Compute returns strictly within each ticker, verifying no multi-week gap corruption
    prev_adj_close = df.groupby("ticker")["adj_close"].shift(1)
    df["ret_cc"] = (df["adj_close"] / prev_adj_close) - 1.0
    df["ret_ov"] = (df["adj_open"] / prev_adj_close) - 1.0
    df["ret_intra"] = (df["adj_close"] / df["adj_open"]) - 1.0

    # Guard against corrupt extreme data spikes from free feeds (e.g. > +500% single-day bad split tick)
    bad_tick = (df["ret_cc"].abs() > 3.0) | (df["ret_ov"].abs() > 3.0) | (df["ret_intra"].abs() > 3.0)
    if bad_tick.any():
        logger.warning("  Sanitizing %d extreme >300%% single-day outlier ticks to NaN.", int(bad_tick.sum()))
        df.loc[bad_tick, ["ret_cc", "ret_ov", "ret_intra"]] = np.nan

    # Save compact 6-column full-precision zstd Parquet (~32 MB vs ~120 MB) for fast Git/cloud portability;
    # store.py deterministically derives dollar_volume, ret_cc, ret_ov, ret_intra on load.
    compact_cols = ["date", "ticker", "close", "adj_close", "adj_open", "volume"]
    df_compact = df[compact_cols].copy()
    df_compact["ticker"] = df_compact["ticker"].astype("category")
    df_compact.to_parquet(prices_path, index=False, compression="zstd", compression_level=9)
    logger.info(
        "  Saved compact prices.parquet: %d rows across %d tickers with valid price history.",
        len(df_compact),
        df["ticker"].nunique(),
    )
    return df


# ---------------------------------------------------------------------------
# Stage 4: Metadata, CIK Mapping & GICS Sector Classification
# ---------------------------------------------------------------------------
def _fetch_yf_sector(ticker: str) -> tuple[str, str, str]:
    """Fetch Yahoo Finance sector & company name for historical constituents not in current S&P 500."""
    try:
        info = yf.Ticker(ticker).info or {}
        sec = normalize_sector(info.get("sector"))
        sub = str(info.get("industry") or "")
        name = str(info.get("shortName") or info.get("longName") or ticker)
        return ticker, sec, name
    except Exception:
        return ticker, "Unknown", ticker


def ingest_metadata(
    all_tickers: set[str],
    df_current: pd.DataFrame,
    df_intervals: pd.DataFrame,
    df_prices: pd.DataFrame,
    refresh: bool = False,
) -> pd.DataFrame:
    meta_path = CURATED_DIR / "metadata.parquet"
    if meta_path.exists() and not refresh:
        df_meta = pd.read_parquet(meta_path)
        logger.info("Stage 4: Loaded cached metadata.parquet (%d tickers).", len(df_meta))
        return df_meta

    logger.info("Stage 4: Building ticker metadata, SEC CIK mapping, and GICS sector table...")

    # 1) SEC official ticker -> CIK map
    sec_bytes = _download_bytes(SEC_TICKERS_URL, RAW_DIR / "sec_company_tickers.json", refresh=refresh)
    sec_json = json.loads(sec_bytes.decode("utf-8"))
    sec_cik_map: dict[str, int] = {}
    sec_name_map: dict[str, str] = {}
    for entry in sec_json.values():
        tk = normalize_ticker(str(entry["ticker"]))
        sec_cik_map[tk] = int(entry["cik_str"])
        sec_name_map[tk] = str(entry.get("title", tk))

    # 2) Current S&P 500 components (exact GICS Sector, Sub-Industry, CIK)
    curr_map: dict[str, dict[str, Any]] = {}
    for _, row in df_current.iterrows():
        tk = normalize_ticker(str(row["Symbol"]))
        cik_val = pd.to_numeric(row.get("CIK"), errors="coerce")
        curr_map[tk] = {
            "company_name": str(row.get("Security", tk)),
            "gics_sector": normalize_sector(str(row.get("GICS Sector", "Unknown"))),
            "gics_sub_industry": str(row.get("GICS Sub-Industry", "")),
            "cik": int(cik_val) if pd.notna(cik_val) else sec_cik_map.get(tk),
        }

    # 3) Company names from historical intervals table
    interval_names: dict[str, str] = {}
    for _, row in df_intervals.iterrows():
        tk = normalize_ticker(str(row["ticker"]))
        if tk not in interval_names and pd.notna(row.get("company")):
            interval_names[tk] = str(row["company"])

    # 4) Price availability stats per ticker
    price_stats = (
        df_prices.groupby("ticker")["date"]
        .agg(first_price_date="min", last_price_date="max", price_row_count="count")
        .to_dict(orient="index")
    )

    # 5) Fetch Yahoo sector for non-current tickers that have price history
    need_sector = [
        tk for tk in sorted(all_tickers)
        if tk in price_stats and (tk not in curr_map or curr_map[tk]["gics_sector"] == "Unknown")
    ]
    yf_sectors: dict[str, tuple[str, str]] = {}
    if need_sector:
        logger.info("  Querying GICS sector metadata for %d former S&P 500 constituents...", len(need_sector))
        with ThreadPoolExecutor(max_workers=6) as pool:
            futs = [pool.submit(_fetch_yf_sector, tk) for tk in need_sector]
            for fut in as_completed(futs):
                tk, sec, nm = fut.result()
                yf_sectors[tk] = (sec, nm)

    rows = []
    for tk in sorted(all_tickers):
        pstat = price_stats.get(tk)
        has_price = pstat is not None and pstat["price_row_count"] >= 20
        cinfo = curr_map.get(tk, {})
        yf_sec, yf_name = yf_sectors.get(tk, ("Unknown", tk))

        sector = cinfo.get("gics_sector") or yf_sec
        if sector == "Unknown" and yf_sec != "Unknown":
            sector = yf_sec

        cik = cinfo.get("cik") or sec_cik_map.get(tk)
        cname = cinfo.get("company_name") or sec_name_map.get(tk) or interval_names.get(tk) or yf_name

        rows.append(
            {
                "ticker": tk,
                "cik": int(cik) if cik is not None else pd.NA,
                "company_name": cname,
                "gics_sector": sector,
                "gics_sub_industry": cinfo.get("gics_sub_industry", ""),
                "first_price_date": pstat["first_price_date"] if pstat else pd.NaT,
                "last_price_date": pstat["last_price_date"] if pstat else pd.NaT,
                "price_row_count": int(pstat["price_row_count"]) if pstat else 0,
                "has_price_data": bool(has_price),
                "is_delisted_gap": not bool(has_price),
            }
        )

    df_meta = pd.DataFrame(rows)
    df_meta["cik"] = df_meta["cik"].astype("Int64")
    df_meta.to_parquet(meta_path, index=False)
    logger.info(
        "  Saved metadata.parquet: %d total tickers (%d with prices, %d delisted gaps, %d with CIK, %d with GICS sector).",
        len(df_meta),
        int(df_meta["has_price_data"].sum()),
        int(df_meta["is_delisted_gap"].sum()),
        int(df_meta["cik"].notna().sum()),
        int((df_meta["gics_sector"] != "Unknown").sum()),
    )
    return df_meta


# ---------------------------------------------------------------------------
# Stage 5: SEC EDGAR Point-in-Time XBRL Fundamentals (Strictly `filed` Date)
# ---------------------------------------------------------------------------
GROSS_PROFIT_TAGS = ["GrossProfit"]
REVENUE_TAGS = [
    "RevenueFromContractWithCustomerExcludingAssessedTax",
    "RevenueFromContractWithCustomerIncludingAssessedTax",
    "Revenues",
    "SalesRevenueNet",
    "SalesRevenueGoodsNet",
    "SalesRevenueServicesNet",
]
COGS_TAGS = [
    "CostOfGoodsAndServicesSold",
    "CostOfRevenue",
    "CostOfGoodsSold",
]
OPINC_TAGS = [
    "OperatingIncomeLoss",
    "IncomeLossFromContinuingOperationsBeforeIncomeTaxesExtraordinaryItemsNoncontrollingInterest",
]
ASSETS_TAGS = ["Assets"]
ALL_REQUIRED_SEC_TAGS = set(GROSS_PROFIT_TAGS + REVENUE_TAGS + COGS_TAGS + OPINC_TAGS + ASSETS_TAGS)
VALID_FORMS = {"10-K", "10-Q", "10-K/A", "10-Q/A"}


def _duration_bucket(dur: int) -> str:
    if 65 <= dur <= 120:
        return "Q"
    if 155 <= dur <= 205:
        return "H1"
    if 245 <= dur <= 295:
        return "9M"
    if 330 <= dur <= 405:
        return "FY"
    return "OTHER"


def _slim_sec_facts(facts_json: dict[str, Any]) -> dict[str, Any]:
    """Retain only the required US-GAAP tags to shrink raw cache ~250x and speed up parsing."""
    us_gaap = facts_json.get("facts", {}).get("us-gaap", {})
    slim = {tag: us_gaap[tag] for tag in ALL_REQUIRED_SEC_TAGS if tag in us_gaap}
    return {"facts": {"us-gaap": slim}}


def _extract_us_gaap_tuples(
    us_gaap: dict[str, Any],
    tag_priority: list[str],
    is_instant: bool,
) -> list[tuple[pd.Timestamp, pd.Timestamp, str, int, str, float]]:
    """Extract sorted list of (filed_date, end_date, bucket, tag_prio, form, val) tuples."""
    rows: list[tuple[pd.Timestamp, pd.Timestamp, str, int, str, float]] = []
    for prio, tag in enumerate(tag_priority):
        node = us_gaap.get(tag)
        if not node:
            continue
        usd_items = node.get("units", {}).get("USD", [])
        for item in usd_items:
            form = str(item.get("form", ""))
            if form not in VALID_FORMS:
                continue
            filed = item.get("filed")
            end = item.get("end")
            val = item.get("val")
            if filed is None or end is None or val is None:
                continue
            try:
                f_ts = pd.Timestamp(filed)
                e_ts = pd.Timestamp(end)
                f_val = float(val)
            except Exception:
                continue
            if is_instant:
                bucket = "INST"
            else:
                start = item.get("start")
                if start is None:
                    continue
                try:
                    dur = (e_ts - pd.Timestamp(start)).days
                except Exception:
                    continue
                bucket = _duration_bucket(dur)
                if bucket == "OTHER":
                    continue
            rows.append((f_ts, e_ts, bucket, prio, form, f_val))
    rows.sort(key=lambda r: r[0])
    return rows


def _compute_pit_ttm_fast(
    facts: list[tuple[pd.Timestamp, pd.Timestamp, str, int, str, float]],
    as_of_filed: pd.Timestamp,
) -> tuple[float | None, pd.Timestamp | None]:
    """Fast strictly causal TTM computation using ONLY facts with filed_date <= as_of_filed."""
    # Deduplicate (end_date, bucket) keeping highest tag priority (lowest prio), then latest filed_date <= as_of_filed
    best: dict[tuple[pd.Timestamp, str], tuple[int, pd.Timestamp, float]] = {}
    for f_ts, e_ts, bucket, prio, _form, val in facts:
        if f_ts > as_of_filed:
            break
        key = (e_ts, bucket)
        prev = best.get(key)
        if prev is None or prio < prev[0] or (prio == prev[0] and f_ts >= prev[1]):
            best[key] = (prio, f_ts, val)

    if not best:
        return None, None

    latest_end = max(k[0] for k in best)

    # Case A: Latest end_date has a full annual FY fact
    fy_latest = best.get((latest_end, "FY"))
    if fy_latest is not None:
        return fy_latest[2], latest_end

    # Collect prior FYs (< latest_end)
    fys = sorted([(e, v[2]) for (e, b), v in best.items() if b == "FY" and e < latest_end], key=lambda x: x[0])

    # Case B: YTD arithmetic (FY_prior + YTD_curr - YTD_prev_yr)
    if fys:
        prior_fy_end, prior_fy_val = fys[-1]
        gap_days = (latest_end - prior_fy_end).days
        if 60 <= gap_days <= 320:
            for b in ("9M", "H1", "Q"):
                curr_ytd = best.get((latest_end, b))
                if curr_ytd is None:
                    continue
                # Find matching prior-year YTD (~365d earlier, within +/- 25d)
                prev_matches = [
                    (e, v[2])
                    for (e, bk), v in best.items()
                    if bk == b and 340 <= (latest_end - e).days <= 390
                ]
                if prev_matches:
                    prev_matches.sort(key=lambda x: x[0])
                    return prior_fy_val + curr_ytd[2] - prev_matches[-1][1], latest_end

    # Case C: Sum of 4 latest standalone quarters spanning ~1 year
    qs = sorted([(e, v[2]) for (e, b), v in best.items() if b == "Q"], key=lambda x: x[0])
    if len(qs) >= 4:
        last4 = qs[-4:]
        span_days = (last4[-1][0] - last4[0][0]).days
        if 240 <= span_days <= 310:
            return sum(v for _, v in last4), latest_end

    # Case D: Fallback to latest FY within 400 days of latest_end
    if fys and (latest_end - fys[-1][0]).days <= 400:
        return fys[-1][1], fys[-1][0]

    return None, None


def _parse_company_sec_pit(ticker: str, cik: int, facts_json: dict[str, Any]) -> list[dict[str, Any]]:
    """Convert raw SEC companyfacts JSON into strictly PIT filing-date snapshots."""
    us_gaap = facts_json.get("facts", {}).get("us-gaap", {})
    if not us_gaap:
        return []

    assets_facts = _extract_us_gaap_tuples(us_gaap, ASSETS_TAGS, is_instant=True)
    if not assets_facts:
        return []

    gp_facts = _extract_us_gaap_tuples(us_gaap, GROSS_PROFIT_TAGS, is_instant=False)
    rev_facts = _extract_us_gaap_tuples(us_gaap, REVENUE_TAGS, is_instant=False)
    cogs_facts = _extract_us_gaap_tuples(us_gaap, COGS_TAGS, is_instant=False)
    opinc_facts = _extract_us_gaap_tuples(us_gaap, OPINC_TAGS, is_instant=False)

    cutoff = pd.Timestamp("2013-01-01")
    filing_dates = sorted({r[0] for r in assets_facts if r[0] >= cutoff})

    records: list[dict[str, Any]] = []
    for fdate in filing_dates:
        # Strictly filter Assets to filed_date <= fdate; pick latest end_date then latest filed_date
        best_a: tuple[pd.Timestamp, pd.Timestamp, str, float] | None = None
        for f_ts, e_ts, _b, _prio, form, val in assets_facts:
            if f_ts > fdate:
                break
            if best_a is None or e_ts > best_a[0] or (e_ts == best_a[0] and f_ts >= best_a[1]):
                best_a = (e_ts, f_ts, form, val)
        if best_a is None:
            continue
        end_date, _af, form, assets_val = best_a
        if not np.isfinite(assets_val) or assets_val <= 0:
            continue

        gp_ttm, gp_end = _compute_pit_ttm_fast(gp_facts, fdate) if gp_facts else (None, None)
        if gp_ttm is None and rev_facts and cogs_facts:
            rev_ttm, rev_end = _compute_pit_ttm_fast(rev_facts, fdate)
            cogs_ttm, cogs_end = _compute_pit_ttm_fast(cogs_facts, fdate)
            if rev_ttm is not None and cogs_ttm is not None and rev_end == cogs_end:
                gp_ttm = rev_ttm - cogs_ttm
                gp_end = rev_end

        opinc_ttm, op_end = _compute_pit_ttm_fast(opinc_facts, fdate) if opinc_facts else (None, None)
        if gp_ttm is None and opinc_ttm is None:
            continue

        gp_ratio = (gp_ttm / assets_val) if gp_ttm is not None else np.nan
        op_roa = (opinc_ttm / assets_val) if opinc_ttm is not None else np.nan
        if pd.notna(gp_ratio) and abs(gp_ratio) > 5.0:
            gp_ratio = np.nan
        if pd.notna(op_roa) and abs(op_roa) > 5.0:
            op_roa = np.nan
        if pd.isna(gp_ratio) and pd.isna(op_roa):
            continue

        rep_end = gp_end or op_end or end_date
        lag_days = int((fdate - rep_end).days)
        if lag_days < 0:
            continue

        records.append(
            {
                "ticker": ticker,
                "cik": cik,
                "filed_date": fdate,
                "end_date": rep_end,
                "filing_lag_days": lag_days,
                "form": form,
                "gp_ttm": gp_ttm if gp_ttm is not None else np.nan,
                "opinc_ttm": opinc_ttm if opinc_ttm is not None else np.nan,
                "assets": assets_val,
                "gross_profitability": gp_ratio,
                "operating_roa": op_roa,
            }
        )
    return records


def ingest_sec_fundamentals(df_meta: pd.DataFrame, refresh: bool = False) -> pd.DataFrame:
    fund_path = CURATED_DIR / "fundamentals_pit.parquet"
    if fund_path.exists() and not refresh:
        df_fund = pd.read_parquet(fund_path)
        logger.info(
            "Stage 5: Loaded cached fundamentals_pit.parquet (%d PIT filings across %d tickers).",
            len(df_fund),
            df_fund["ticker"].nunique(),
        )
        return df_fund

    SEC_RAW_DIR.mkdir(parents=True, exist_ok=True)
    targets = df_meta[df_meta["has_price_data"] & df_meta["cik"].notna()][["ticker", "cik"]].drop_duplicates()
    logger.info(
        "Stage 5: Fetching & parsing SEC EDGAR XBRL companyfacts for %d CIKs (polite ~7.5 req/s rate limit)...",
        len(targets),
    )

    session = requests.Session()
    session.headers.update({"User-Agent": SEC_USER_AGENT, "Accept-Encoding": "gzip, deflate"})

    all_records: list[dict[str, Any]] = []
    fetched_count = 0
    cached_count = 0
    failed_count = 0

    for idx, row in enumerate(targets.itertuples(index=False), start=1):
        tk = str(row.ticker)
        cik = int(row.cik)
        cache_file = SEC_RAW_DIR / f"CIK{cik:010d}.json.gz"

        facts_json: dict[str, Any] | None = None
        if cache_file.exists() and not refresh:
            try:
                with gzip.open(cache_file, "rt", encoding="utf-8") as fh:
                    facts_json = json.load(fh)
                cached_count += 1
            except Exception:
                facts_json = None

        if facts_json is None:
            url = SEC_COMPANYFACTS_URL.format(cik=cik)
            t0 = time.monotonic()
            try:
                resp = session.get(url, timeout=30)
                if resp.status_code == 200:
                    facts_json = _slim_sec_facts(resp.json())
                    with gzip.open(cache_file, "wt", encoding="utf-8", compresslevel=1) as fh:
                        json.dump(facts_json, fh)
                    fetched_count += 1
                elif resp.status_code == 429:
                    logger.warning("  SEC 429 rate-limit hit at CIK %010d; sleeping 3s...", cik)
                    time.sleep(3.0)
                    resp = session.get(url, timeout=30)
                    if resp.status_code == 200:
                        facts_json = _slim_sec_facts(resp.json())
                        with gzip.open(cache_file, "wt", encoding="utf-8", compresslevel=1) as fh:
                            json.dump(facts_json, fh)
                        fetched_count += 1
                    else:
                        failed_count += 1
                else:
                    failed_count += 1
            except Exception:
                failed_count += 1

            # Stay comfortably under SEC's 10 req/sec fair-access ceiling (~7.5 req/s)
            elapsed = time.monotonic() - t0
            if elapsed < 0.135:
                time.sleep(0.135 - elapsed)

        if facts_json:
            recs = _parse_company_sec_pit(tk, cik, facts_json)
            all_records.extend(recs)

        if idx % 75 == 0 or idx == len(targets):
            logger.info(
                "  SEC EDGAR progress: %d / %d (fetched=%d, cached=%d, failed=%d, pit_rows=%d)",
                idx,
                len(targets),
                fetched_count,
                cached_count,
                failed_count,
                len(all_records),
            )

    df_fund = pd.DataFrame(all_records)
    if not df_fund.empty:
        df_fund = df_fund.sort_values(["ticker", "filed_date", "end_date"]).drop_duplicates(
            subset=["ticker", "filed_date"], keep="last"
        ).reset_index(drop=True)
    df_fund.to_parquet(fund_path, index=False)
    logger.info(
        "  Saved fundamentals_pit.parquet: %d PIT snapshots across %d tickers (median filing lag: %.0f days).",
        len(df_fund),
        df_fund["ticker"].nunique() if not df_fund.empty else 0,
        float(df_fund["filing_lag_days"].median()) if not df_fund.empty else 0.0,
    )
    return df_fund


# ---------------------------------------------------------------------------
# Stage 6: Coverage Audit & DuckDB Analytical Catalog
# ---------------------------------------------------------------------------
def build_coverage_audit_and_duckdb(
    df_const: pd.DataFrame,
    df_prices: pd.DataFrame,
    df_fund: pd.DataFrame,
    trading_dates: pd.DatetimeIndex,
) -> pd.DataFrame:
    logger.info("Stage 6: Computing daily survivorship/coverage audit and writing DuckDB catalog...")

    # Price presence matrix (date, ticker)
    price_keys = df_prices[["date", "ticker"]].assign(has_px=1)
    merged = df_const.merge(price_keys, on=["date", "ticker"], how="left")
    merged["has_px"] = merged["has_px"].fillna(0).astype(int)

    # First PIT filing date per ticker to audit fundamental coverage cleanly
    if not df_fund.empty:
        first_filed = df_fund.groupby("ticker")["filed_date"].min().rename("first_filed_date")
        merged = merged.merge(first_filed, on="ticker", how="left")
        merged["has_fund"] = ((merged["has_px"] == 1) & (merged["date"] >= merged["first_filed_date"])).astype(int)
    else:
        merged["has_fund"] = 0

    daily = (
        merged.groupby("date")
        .agg(
            sp500_constituent_count=("ticker", "count"),
            price_covered_count=("has_px", "sum"),
            fundamental_covered_count=("has_fund", "sum"),
        )
        .reindex(trading_dates)
        .reset_index()
        .rename(columns={"index": "date"})
    )
    daily["coverage_pct"] = daily["price_covered_count"] / daily["sp500_constituent_count"].replace(0, np.nan)
    daily["fundamental_coverage_pct"] = daily["fundamental_covered_count"] / daily["sp500_constituent_count"].replace(0, np.nan)
    daily.to_parquet(CURATED_DIR / "coverage_audit.parquet", index=False)

    # Build DuckDB database registering curated Parquet files as native views
    if DUCKDB_PATH.exists():
        DUCKDB_PATH.unlink()
    con = duckdb.connect(str(DUCKDB_PATH))
    tables = [
        "prices",
        "spy_benchmark",
        "constituents",
        "metadata",
        "factors_ff",
        "fundamentals_pit",
        "coverage_audit",
    ]
    for tbl in tables:
        pq = (CURATED_DIR / f"{tbl}.parquet").as_posix()
        con.execute(f"CREATE OR REPLACE VIEW {tbl} AS SELECT * FROM read_parquet('{pq}');")
    con.close()

    logger.info(
        "  Saved coverage_audit.parquet & DuckDB catalog (%s). Coverage: %.1f%% (start) -> %.1f%% (end).",
        DUCKDB_PATH.name,
        float(daily["coverage_pct"].iloc[0] * 100.0),
        float(daily["coverage_pct"].iloc[-1] * 100.0),
    )
    return daily


def run_full_ingestion(refresh: bool = False) -> None:
    CURATED_DIR.mkdir(parents=True, exist_ok=True)
    RAW_DIR.mkdir(parents=True, exist_ok=True)

    ingest_ff_factors(refresh=refresh)
    df_hist, df_intervals, df_current = ingest_sp500_raw(refresh=refresh)
    df_spy = ingest_spy_benchmark(refresh=refresh)
    trading_dates = pd.DatetimeIndex(df_spy["date"].sort_values().unique())

    df_const, all_tickers, _ = expand_daily_constituents(df_hist, trading_dates)
    df_prices = ingest_equity_prices(sorted(all_tickers), trading_dates, refresh=refresh)
    df_meta = ingest_metadata(all_tickers, df_current, df_intervals, df_prices, refresh=refresh)
    df_fund = ingest_sec_fundamentals(df_meta, refresh=refresh)
    build_coverage_audit_and_duckdb(df_const, df_prices, df_fund, trading_dates)
    logger.info("All data ingestion stages complete!")


def main() -> None:
    parser = argparse.ArgumentParser(description="Ingest PIT equity, Ken French, and SEC EDGAR datasets.")
    parser.add_argument("--refresh", action="store_true", help="Force re-download of all cached raw & curated data.")
    args = parser.parse_args()
    run_full_ingestion(refresh=args.refresh)


if __name__ == "__main__":
    main()
