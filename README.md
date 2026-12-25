# Orthogon — Market-Neutral Long/Short Equity Backtester & Factor Risk Engine

**Live Interactive Terminal:** https://market-neutral-backtester.vercel.app  
**1-Page Quant Research Note:** [docs/Factor_Research_Memo.md](docs/Factor_Research_Memo.md)

**Orthogon** is a point-in-time cross-sectional equity backtester and Fama-French factor risk engine modeled after institutional multi-strategy pod-shop workflows: strict zero-look-ahead alignment, simultaneous Dollar / GICS Sector / Ex-Ante Beta neutrality via SVD-orthonormalized convex dual projection, realistic trading friction and tiered short-borrow costs, causal drawdown circuit breakers, Newey-West HAC factor attribution, and explicit survivorship-bias auditing.

![Orthogon Overview — Cumulative Gross vs. Net Spread vs. SPY](docs/screenshots/01_overview.png)

---

## Empirical Baseline Results (2015–2026)

All runs below evaluate **3,013 NYSE trading days** (`2015-01-02` – `2026-12-24`, 2014 causal warmup) across point-in-time historical S&P 500 constituents with **GICS Sector + Ex-Ante Beta neutrality**, monthly rebalancing, `t+1 Close` execution, **5 bps** commission+slippage, and tiered annualized short borrow (**25 bps GC / 100 bps Warm / 300 bps HTB**).

### Fixed 2.0x Gross Leverage (Un-Targeted, No Circuit Breaker)
[Launch Live Comparison →](https://market-neutral-backtester.vercel.app/?strategy=pod_blend&tab=compare&sector=1&beta=1&vol=0&cb=0)

| Strategy Sleeve | Gross CAGR | Net CAGR | Ann. Vol | Gross / Net Sharpe | Max DD | Realized SPY β | 1-Way Turnover | Cost Drag | FF6 Net Alpha (NW t) |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| **12–1M Momentum** | +3.88% | **+1.24%** | 16.17% | +0.32 / **+0.16** | -42.75% | -0.019 | 9.8x | 2.57% | +0.42% (t=+0.15) |
| **ST Reversal (5d)** | +0.75% | **-2.65%** | 10.87% | +0.12 / **-0.19** | -39.68% | +0.056 | 21.9x | 3.42% | -1.86% (t=-0.57) |
| **Idiosyncratic Low-Vol** | +2.18% | **-0.51%** | 11.75% | +0.24 / **+0.02** | -30.35% | -0.126 | 7.7x | 2.67% | +0.10% (t=+0.04) |
| **SEC EDGAR PIT Quality** | -0.29% | **-1.68%** | 9.54% | +0.02 / **-0.13** | -42.63% | -0.025 | 2.9x | 1.40% | -1.76% (t=-0.76) |
| **Equal-Risk Pod Blend** | +1.57% | **-0.91%** | **6.66%** | +0.27 / **-0.10** | **-22.43%** | **-0.030** | 10.5x | 2.47% | -1.13% (t=-0.77) |

### Default Institutional Risk Profile (10% Causal EWMA Vol Target + -10%/-5% Drawdown Circuit Breaker)
[Launch Live Default Pod →](https://market-neutral-backtester.vercel.app/?strategy=pod_blend&sector=1&beta=1&vol=1&cb=1) · [2020 COVID Stress →](https://market-neutral-backtester.vercel.app/?strategy=pod_blend&sector=1&beta=1&vol=1&cb=1&window=covid_2020) · [2022 Rate-Hike Stress →](https://market-neutral-backtester.vercel.app/?strategy=momentum_12_1&sector=1&beta=1&vol=1&cb=1&window=rate_hike_2022)

- **Why net returns are flat/negative on default settings (and why that is the point):** Plain-vanilla academic S&P 500 factors have been heavily crowded post-2015. Once look-ahead bias, index-inclusion bias, and period-end accounting leakage are eliminated, raw gross premia (`+0.75%` to `+3.88%/yr`) are largely absorbed by `1.2%–3.4%/yr` of realistic slippage and tiered short-borrow drag.
- **Ex-ante beta neutralization matters dramatically:** On Fixed 2.0x `Idiosyncratic Low-Vol`, naive dollar-neutral construction carries a **-0.567** realized SPY beta and suffers **-9.54% Net CAGR (-80.32% Max DD)**; adding Vasicek-shrunk ex-ante beta neutralization collapses realized SPY beta to **-0.126** and improves Net CAGR by **+903 bps/yr** (`-0.51%`, `-30.35%` Max DD).
- **Risk diversification works even without positive net alpha:** Because `ST Reversal` correlates negatively (`-0.09` to `-0.15`) with Momentum, Low-Vol, and Quality, causal inverse-volatility blending cuts Max Drawdown nearly in half (`-42.75% → -22.43%` fixed gross; **`-6.91%`** under vol targeting + circuit breaker vs. SPY `-33.72%`) while delivering **`+2.60%` net during the 2020 COVID shock**.

Read the full empirical breakdown and next-stage research agenda in **[docs/Factor_Research_Memo.md](docs/Factor_Research_Memo.md)**.

---

## Dashboard Walkthrough

### Fama-French 5-Factor + Momentum Attribution (Newey-West HAC, L=5)
Separates true annualized idiosyncratic alpha from `Mkt-RF`, `SMB`, `HML`, `RMW`, `CMA`, and `Mom` loadings using official Kenneth French daily factors and autocorrelation-robust Newey-West standard errors.

![Fama-French 5-Factor + Momentum Attribution](docs/screenshots/02_attribution.png)

### Multi-Strategy Pod Blend & Pairwise Correlation Matrix
Evaluates all 4 orthogonal sleeves and the causal inverse-volatility Pod Blend side by side under identical neutrality, friction, and risk controls.

![Pod Blend & Multi-Strategy Comparison](docs/screenshots/03_compare.png)

### Point-in-Time Data Integrity & Survivorship Bias Audit
Quantifies daily S&P 500 constituent price coverage (`73.4% → 99.8%`), SEC EDGAR reporting lag (`filed_date − end_date`, median 36–37 days), and audited delisted price gaps directly inside the dashboard.

![Data Integrity, Universe Coverage & SEC Filing Lag Audit](docs/screenshots/04_integrity.png)

---

## Architecture & Quantitative Core

Strict separation between a **UI-agnostic, vectorized Python research core** (`quant_core/`) and a **thin FastAPI + React/TypeScript terminal** (`api/`, `web/`):

```text
market-neutral-backtester/
├── data/
│   └── curated/              # Compact zstd Parquet (~34 MB total: prices, constituents, factors, fundamentals_pit, coverage_audit)
├── docs/
│   ├── Factor_Research_Memo.md
│   └── screenshots/
├── quant_core/               # Pure, zero-UI Python research engine (NumPy / Pandas / SciPy / statsmodels / PyArrow)
│   ├── data/                 # Ingestion CLI, PIT alignment, universe masking, survivorship & filing-lag audit
│   ├── signals/              # Causal signals: 12-1M Momentum, ST Reversal, Idiosyncratic Low-Vol, SEC EDGAR PIT Quality
│   ├── portfolio/            # SVD-orthonormalized dual projection (Dollar/Sector/Beta neutrality + single-name caps + EWMA vol target)
│   ├── execution/            # Strict t+1 Close / t+1 Open lag, bps slippage, GC/Warm/HTB borrow tiers, CB hysteresis, Pod Blend
│   ├── attribution/          # FF5+Mom OLS with Newey-West HAC SEs, Sharpe, Sortino, Calmar, 95% Hist/Param VaR, CVaR
│   └── validation/           # Chronological IS/OOS splits, annual walk-forward, 2020 COVID & 2022 rate-hike stress windows
├── api/                      # FastAPI + Pydantic v2 serving layer (in-memory matrix engine + response cache)
├── web/                      # React + Vite + TypeScript + Tailwind + Apache ECharts with shareable URL query state
└── tests/                    # Automated 34-test pytest suite (bit-for-bit look-ahead bias, neutrality, accounting, ground truth)
```

### Exact Convex Neutrality Solver (`quant_core/portfolio/constructor.py`)
At each rebalance date `t`, active decile weights solve:
$$\min_{w \in [-c, c]^N} \frac{1}{2} \|w - \alpha w_0\|_2^2 \quad \text{s.t.} \quad A_t w = \mathbf{0}$$
where $A_t$ encodes dollar neutrality ($\mathbf{1}^\top w = 0$), optional GICS sector neutrality ($S_t^\top w = \mathbf{0}$), and optional ex-ante beta neutrality ($\hat{\beta}_t^\top w = 0$ via Vasicek-shrunk trailing 126d SPY betas). SVD orthonormalizes $A_t$ to condition number `1.0`, and the smooth unconstrained dual in $K \le 12$ Lagrange multipliers is solved via L-BFGS-B + active-set polishing (with analytical-Jacobian trust-region fallback on heavily box-constrained kinks), enforcing neutrality and single-name caps to `< 1e-10`.

---

## Design Trade-Offs & Known Limitations

- **Unnetted Multi-Pod Accounting (`pod_blend`):** `build_equal_risk_pod_blend` aggregates weighted averages of each sleeve's standalone gross returns, slippage, and borrow fees. In a real central risk book, opposing positions and trades across pods net internally, so reported Pod Blend friction is a conservative upper bound; conversely, daily inverse-volatility sleeve-weight shifts (`omega[t]`) do not charge separate sleeve-reallocation turnover.
- **Rebalance-Date Position Caps vs. Inter-Rebalance Drift:** Single-name weight caps (e.g., `5.0%`) bind strictly on rebalance execution dates (`max_rebalance_weight <= 5.00%`). Between monthly rebalances, winning/losing positions drift naturally (e.g., reaching `6.77%` on Fixed 2.0x Pod Blend); both **Rebal Cap** and **Drifted Max** are displayed explicitly in the UI.
- **Reconstitution Bias Eliminated vs. Residual Delisting Gaps:** Historical S&P 500 membership snapshots (`fja05680/sp500`) prevent index-inclusion look-ahead (e.g., `TSLA` enters post-Dec 2020; pure renames like `FB`→`META` are mapped). However, free Yahoo Finance feeds drop `143` acquired/delisted former constituents (e.g., `SIVB`, `FRC`, `TWTR`, `ATVI`, `CELG`); daily realized coverage (`73.4% → 99.8%`, `88.0%` mean) is audited live in `coverage_audit.parquet`.
- **Current-Day GICS Snapshots & Modeled Borrow Schedule:** Free feeds supply point-in-current-time GICS sector classifications rather than pre-2018 historical GICS reclassifications, and short-borrow tiers (`GC` / `Warm` / `HTB`) are assigned causally from trailing 21d ADV and 63d realized volatility rather than proprietary prime-brokerage locate tapes.
- **Self-Financing Excess-Return Convention:** Because dollar-neutral weights satisfy $\sum w_i = 0$, the long/short spread return is already a zero-net-investment excess return over cash; Sharpe ratios and Fama-French regressions use $R^{\text{LS}}_d$ directly without double-subtracting `RF`.

---

## Verification Suite (`pytest`)

All **34 automated tests** run via GitHub Actions ([.github/workflows/ci.yml](.github/workflows/ci.yml)) and locally:

1. **Mandatory Bit-for-Bit Look-Ahead Bias Proofs (`tests/test_lookahead_bias.py`):** Adversarially mutates all prices, volumes, SPY returns, universe masks, and SEC EDGAR filings strictly after arbitrary cutoff `T` (including injecting bogus `10-K/A` restatements filed on `T+1` for prior fiscal periods) and asserts **bit-for-bit identical** signals, rebalance weights, costs, and Gross/Net returns up through `T` across all 4 strategies + Pod Blend in both `t+1 Close` and `t+1 Open` modes — on both synthetic panels and the live cached Parquet dataset.
2. **Neutrality, Caps & Exact Accounting (`tests/test_neutrality_and_accounting.py`):** Verifies dollar/sector/ex-ante beta neutrality (`< 1e-8`), single-name rebalance caps, exact daily `gross - tx_cost - borrow_cost == net` (`< 1e-12`), and drawdown circuit-breaker triggering + recovery hysteresis.
3. **Analytical Ground Truth & API Checks (`tests/test_metrics_and_attribution.py`, `tests/test_api.py`):** Matches hand-computed CAGR, Sharpe, Sortino, Max DD, Calmar, 95% Historical/Parametric VaR, synthetic FF5+Momentum alpha/beta recovery, and FastAPI endpoint serialization.

---

## Quick Start

Compact curated Parquet datasets (`~34 MB`) are included in `data/curated/` so cloning and running the test suite or dashboard works immediately with zero downloads.

```powershell
# 1. Install environment
uv venv --python 3.13
uv pip install -e ".[dev]"

# 2. Run the full 34-test verification suite
.\.venv\Scripts\pytest.exe

# 3. Serve FastAPI + built React dashboard on http://127.0.0.1:8000
cd web && npm install && npm run build && cd ..
.\.venv\Scripts\uvicorn.exe api.main:app --host 127.0.0.1 --port 8000

# Optional: refresh raw historical prices, Ken French feeds & SEC EDGAR XBRL (~4 min)
.\.venv\Scripts\python.exe -m quant_core.data.ingest --refresh
```
