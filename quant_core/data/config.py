"""Central configuration, canonical paths, and ticker/sector normalization maps."""

from __future__ import annotations

import os
from pathlib import Path
from dotenv import load_dotenv

PROJECT_ROOT = Path(__file__).resolve().parents[2]
load_dotenv(PROJECT_ROOT / ".env")

DATA_DIR = PROJECT_ROOT / "data"
RAW_DIR = DATA_DIR / "raw"
SEC_RAW_DIR = RAW_DIR / "sec_facts"
CURATED_DIR = DATA_DIR / "curated"
DUCKDB_PATH = CURATED_DIR / "market_data.duckdb"

# Default date range: 1 full year of warmup (2014) for 12-1M momentum so live backtests begin 2015-01-02
DATA_START_DATE = os.getenv("DATA_START_DATE", "2014-01-01")
BACKTEST_DEFAULT_START = os.getenv("BACKTEST_DEFAULT_START", "2015-01-02")

# SEC EDGAR fair-access User-Agent
SEC_USER_AGENT = os.getenv(
    "SEC_USER_AGENT",
    "OrthogonResearch/1.0 (research@orthogon-quant.example)",
)

# Upstream Free Data Sources
SP500_HISTORICAL_URL = (
    "https://raw.githubusercontent.com/fja05680/sp500/master/"
    "S%26P%20500%20Historical%20Components.csv"
)
SP500_INTERVALS_URL = (
    "https://raw.githubusercontent.com/fja05680/sp500/master/"
    "S%26P%20500%20Ticker%20Intervals.csv"
)
SP500_CURRENT_URL = (
    "https://raw.githubusercontent.com/fja05680/sp500/master/"
    "S%26P%20500%20Current%20Components.csv"
)
FF5_DAILY_ZIP_URL = (
    "https://mba.tuck.dartmouth.edu/pages/faculty/ken.french/ftp/"
    "F-F_Research_Data_5_Factors_2x3_daily_CSV.zip"
)
FF_MOM_DAILY_ZIP_URL = (
    "https://mba.tuck.dartmouth.edu/pages/faculty/ken.french/ftp/"
    "F-F_Momentum_Factor_daily_CSV.zip"
)
SEC_TICKERS_URL = "https://www.sec.gov/files/company_tickers.json"
SEC_COMPANYFACTS_URL = "https://data.sec.gov/api/xbrl/companyfacts/CIK{cik:010d}.json"

# Explicit pure corporate ticker renames (same legal entity, continuous Yahoo Finance series).
# Only maps unambiguous single-entity symbol changes within the 2014-present window;
# delisted / acquired entities are intentionally NOT mapped and are audited as delisted gaps.
TICKER_RENAME_MAP: dict[str, str] = {
    "FB": "META",
    "ANTM": "ELV",
    "WLP": "ELV",
    "PCLN": "BKNG",
    "UTX": "RTX",
    "BBT": "TFC",
    "BLL": "BALL",
    "JEC": "J",
    "COH": "TPR",
    "KORS": "CPRI",
    "TMK": "GL",
    "CDAY": "DAY",
    "FISV": "FI",
    "ABC": "COR",
    "PKI": "RVTY",
    "FLT": "CPAY",
    "RE": "EG",
    "HCP": "DOC",
    "PEAK": "DOC",
    "FBHS": "FBIN",
    "COG": "CTRA",
    "WLTW": "WTW",
    "NLOK": "GEN",
    "SYMC": "GEN",
    "CTL": "LUMN",
    "HRS": "LHX",
    "ARNC": "HWM",
    "HFC": "DINO",
    "BHI": "BKR",
    "ACE": "CB",
    "MYL": "VTRS",
    "TYC": "JCI",
    "LUK": "JEF",
    "ADS": "BFH",
    "DISCA": "WBD",
    "DISCK": "WBD",
    "VIAB": "PARA",
    "VIAC": "PARA",
    "CBS": "PARA",
    "BRCM": "AVGO",
    "DWDP": "DD",
    "KRFT": "KHC",
    "KFT": "KHC",
    "WAG": "WBA",
    "WRK": "SW",
    "MHFI": "SPGI",
    "HCN": "WELL",
    "RRC": "RRC",
    "GGP": "GGP",
    "CAM": "CAM",
    "MMC": "MMC",
    "PX": "LIN",
    "Q": "IQV",
    "CCE": "CCEP",
    "BF.B": "BF-B",
    "BRK.B": "BRK-B",
}

# Normalize Yahoo Finance sector labels to standard 11 GICS sector names
YAHOO_TO_GICS_SECTOR: dict[str, str] = {
    "Technology": "Information Technology",
    "Information Technology": "Information Technology",
    "Healthcare": "Health Care",
    "Health Care": "Health Care",
    "Financial Services": "Financials",
    "Financials": "Financials",
    "Consumer Cyclical": "Consumer Discretionary",
    "Consumer Discretionary": "Consumer Discretionary",
    "Consumer Defensive": "Consumer Staples",
    "Consumer Staples": "Consumer Staples",
    "Communication Services": "Communication Services",
    "Industrials": "Industrials",
    "Energy": "Energy",
    "Utilities": "Utilities",
    "Real Estate": "Real Estate",
    "Basic Materials": "Materials",
    "Materials": "Materials",
}

GICS_SECTORS = [
    "Communication Services",
    "Consumer Discretionary",
    "Consumer Staples",
    "Energy",
    "Financials",
    "Health Care",
    "Industrials",
    "Information Technology",
    "Materials",
    "Real Estate",
    "Utilities",
]


def normalize_ticker(raw_ticker: str) -> str:
    """Canonicalize an S&P 500 ticker for Yahoo Finance & cross-table joins."""
    t = raw_ticker.strip().upper()
    # First handle explicit rename map (including dotted symbols)
    if t in TICKER_RENAME_MAP:
        return TICKER_RENAME_MAP[t]
    # Yahoo Finance uses '-' instead of '.' for share classes (e.g., BRK.B -> BRK-B)
    t_hyphen = t.replace(".", "-")
    return TICKER_RENAME_MAP.get(t_hyphen, t_hyphen)


def normalize_sector(raw_sector: str | None) -> str:
    """Normalize Yahoo/Wikipedia sector strings into canonical 11 GICS sectors."""
    if not raw_sector or not isinstance(raw_sector, str):
        return "Unknown"
    cleaned = raw_sector.strip()
    return YAHOO_TO_GICS_SECTOR.get(cleaned, "Unknown")
