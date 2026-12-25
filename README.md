# ATLAS // Market-Neutral Long/Short Equity Backtester & Factor Risk Engine

**Live Dashboard:** https://market-neutral-backtester.vercel.app  
**Repository:** https://github.com/dannyz30w/market-neutral-backtester

An institutional-style, point-in-time **Market-Neutral Long/Short Equity Backtester and Factor Risk Engine** designed to mirror multi-strategy hedge fund pod-shop research standards: strict zero-look-ahead alignment, dollar/sector/ex-ante beta neutrality via exact convex dual projection, realistic trading friction & tiered short-borrow costs, drawdown circuit breakers, Fama-French 5-Factor + Momentum Newey-West attribution, and transparent data-integrity auditing.

---

## Architecture

Clean separation between a **UI-agnostic, vectorized Python research core** (`quant_core/`) and a **thin FastAPI + React/TypeScript research terminal** (`api/`, `web/`):

```text
market-neutral-backtester/
├── data/
│   ├── raw/                  # Cached downloads (Ken French ZIPs, S&P snapshots, SEC EDGAR gzipped JSON)
│   └── curated/              # Partitioned Parquet + DuckDB catalog (prices, constituents, factors, fundamentals_pit, coverage_audit)
├── quant_core/               # Pure, zero-UI Python research engine (NumPy / Pandas / SciPy / statsmodels / DuckDB)
│   ├── data/                 # Ingestion CLI, PIT alignment, universe masking, survivorship & filing-lag audit
│   ├── signals/              # Causal signals: 12-1M Momentum, ST Reversal, Idiosyncratic Low-Vol, SEC EDGAR PIT Quality
│   ├── portfolio/            # Exact dual-projected Dollar/Sector/Beta neutrality, single-name caps, causal EWMA vol targeting
│   ├── execution/            # Strict t+1 Close / t+1 Open execution, bps slippage, GC/Warm/HTB borrow tiers, CB hysteresis, Pod Blend
│   ├── attribution/          # FF5+Momentum OLS with Newey-West HAC SEs, Sharpe, Sortino, Calmar, 95% Hist/Param VaR, CVaR
│   └── validation/           # Chronological IS/OOS splits, annual walk-forward, 2020 COVID & 2022 rate-hike stress windows
├── api/                      # FastAPI + Pydantic v2 serving layer (sub-second backtests from in-memory matrices)
├── web/                      # React + Vite + TypeScript + Tailwind + Apache ECharts dark quant terminal
└── tests/                    # Automated pytest suite (mandatory bit-for-bit look-ahead test, neutrality, accounting, ground truth)
```

---

## Core Quantitative Methodology

### 1. Strategies (4 Orthogonal Sleeves + Equal-Risk Pod Blend)
1. **12–1M Cross-Sectional Momentum (`momentum_12_1`):** Cumulative total return from `t-252` to `t-21`, skipping the most recent 21 trading days to remove short-term reversal contamination (optional volatility-scaled variant).
2. **Short-Term Mean Reversion (`reversal_st`):** Negative trailing `k`-day total return (`5d` / `10d` / `21d`), capturing liquidity provision and overreaction reversal while exposing realistic Gross-vs-Net turnover drag.
3. **Idiosyncratic Low-Volatility (`low_vol_idio`):** Negative annualized residual volatility from a strictly causal 126-day rolling market-model regression against `SPY`, isolating idiosyncratic risk from structural market beta.
4. **SEC EDGAR PIT Fundamental Quality (`quality_pit`):** Novy-Marx Gross Profitability (`TTM Gross Profit / Total Assets`, with `TTM Operating Income / Total Assets` fallback for financials), joined strictly on SEC **`filed_date <= t`** via causal `searchsorted`, never fiscal period end date (`end_date`).
5. **Equal-Risk Multi-Strategy Pod Blend (`pod_blend`):** Combines all 4 sleeves using strictly causal (`t-1` shifted) trailing 63-day inverse-volatility risk weights bounded in `[10%, 45%]`.

### 2. Exact Convex Constrained Neutrality (`quant_core/portfolio/constructor.py`)
At every rebalance date `t`, target weights solve:
$$\min_{w \in [-c, c]^N} \frac{1}{2} \|w - \alpha w_0\|_2^2 \quad \text{s.t.} \quad A_t w = \mathbf{0}$$
where $A_t$ enforces **dollar neutrality** ($\mathbf{1}^\top w = 0$), optional **GICS sector neutrality** ($S_t^\top w = \mathbf{0}$), and optional **ex-ante beta neutrality** ($\hat{\beta}_t^\top w = 0$, using Vasicek-shrunk trailing 126-day SPY betas $\hat{\beta}_i = 0.75\hat{\beta}^{\text{OLS}}_i + 0.25$). The constraint matrix is SVD-orthonormalized and solved via its smooth unconstrained convex dual in $K \le 12$ Lagrange multipliers plus active-set polishing, achieving neutrality and single-name caps to $< 10^{-10}$ in `< 1 ms` per rebalance.

### 3. Execution Friction, Self-Financing Accounting & Risk Controls
- **Execution Lag:** Signals formed at Close(`t`) execute no earlier than **Close(`t+1`)** (default) or **Open(`t+1`)** (with exact multiplicative overnight/intraday total-return decomposition $(1+r^{\text{ov}})(1+r^{\text{intra}}) = 1+r^{\text{cc}}$).
- **Costs:** Commission + slippage (`bps` per dollar traded) plus strictly causal tiered annualized short-borrow rates (`GC` / `Warm` / `HTB`, assigned from trailing 21d ADV and trailing 63d realized vol).
- **Exact Identity:** On every single day $d$, $R^{\text{net}}_d = R^{\text{gross}}_d - C^{\text{tx}}_d - C^{\text{borrow}}_d$.
- **Self-Financing Excess Returns:** Because $\sum_i w_i = 0$, the L/S spread is already an excess return over cash; Sharpe ratios and Fama-French regressions use $R^{\text{LS}}_d$ directly without double-subtracting $R_f$.
- **Drawdown Circuit Breaker:** Halves target gross leverage on `t+1` when realized net drawdown breaches trigger (e.g. `-10%`), holding reduced exposure until drawdown recovers inside hysteresis threshold (e.g. `-5%`).

---

## Data Integrity & Methodology Disclosure (Honest Bias Audit)

Institutional quant evaluation depends on understanding both **eliminated biases** and **residual free-data caveats**:

1. **Reconstitution / Index-Inclusion Look-Ahead Bias — Eliminated:** Daily universe eligibility is built from `fja05680/sp500` historical S&P 500 constituent snapshots (1996–2026). Stocks only become tradable on their actual index inclusion dates (e.g., `TSLA` post-Dec 2020, `SMCI` post-Mar 2024). Unambiguous single-entity renames (`FB`→`META`, `ANTM`→`ELV`, `UTX`→`RTX`, etc.) are explicitly mapped in `quant_core/data/config.py`.
2. **Residual Delisting Survivorship Bias — Quantified & Disclosed:** Free Yahoo Finance price series omit many acquired, merged, or bankrupt former constituents (e.g., `SIVB`, `FRC`, `TWTR`, `ATVI`, `CELG`). Rather than hiding this limitation, `coverage_audit.parquet` and the dashboard's **Data Integrity & Bias** tab chart exact daily constituent coverage over time (`N_available / N_constituents`) and list audited delisted gaps. Directionally, missing distress delistings tend to understate short-leg alpha in Momentum/Quality and overstate long-leg rebounds in Mean Reversion.
3. **SEC EDGAR Point-in-Time Filing Alignment — Zero Period-End Leakage:** All SEC XBRL facts are indexed by `filed_date`, never `end_date` (median reporting lag ~35–45 days). Restatements (`10-K/A`, `10-Q/A`) published after date `t` are strictly invisible on or before `t`.
4. **GICS Sector Snapshots & Borrow Schedule:** Free feeds provide current-day GICS sector tags (not historical pre-2018 GICS restructurings), and short-borrow tiers are modeled causally from trailing ADV/vol rather than proprietary prime-brokerage locate tapes.

---

## Quick Start

### 1. Setup & Data Ingestion
```powershell
uv venv --python 3.13
uv pip install -e ".[dev]"

# One-time ingestion into data/curated/ (Parquet + DuckDB)
.\.venv\Scripts\python.exe -m quant_core.data.ingest
```

### 2. Run Verification Suite (`pytest`)
```powershell
.\.venv\Scripts\pytest.exe
```
Verifies:
- **Mandatory Automated Look-Ahead Bias Test:** Mutates all prices, volumes, SPY returns, universe membership, and SEC EDGAR filings (including adversarial restatements) strictly after cutoff date `T`, proving bit-for-bit identical weights and returns through `T` across all 4 strategies + Pod Blend in both `t+1 Close` and `t+1 Open` modes (on both synthetic and live cached DuckDB datasets).
- **Neutrality & Accounting Invariants:** Dollar/sector/ex-ante beta neutrality `< 1e-8`, single-name caps, `gross - tx - borrow == net` to `< 1e-12`, and drawdown circuit-breaker triggering + recovery.
- **Analytical Ground Truth:** Hand-computed CAGR, Sharpe, Sortino, Max DD, Calmar, 95% Historical/Parametric VaR, and synthetic FF5+Momentum alpha/beta recovery.

### 3. Launch Backend + Dashboard
```powershell
# Terminal 1: FastAPI backend (loads DuckDB/Parquet into memory)
.\.venv\Scripts\uvicorn.exe api.main:app --host 127.0.0.1 --port 8000

# Terminal 2: React/Vite research dashboard
cd web
npm install
npm run dev
```
Open `http://127.0.0.1:5173` in your browser.
