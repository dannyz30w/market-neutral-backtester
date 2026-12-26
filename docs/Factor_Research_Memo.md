# Empirical Research Note: Why Vanilla S&P 500 Cross-Sectional Factors Compress After Friction — and What Risk Controls Actually Solve

**Platform:** Orthogon Market-Neutral L/S Backtester & Factor Risk Engine  
**Sample:** January 2, 2015 – December 24, 2026 (3,013 NYSE trading days; 2014 causal warmup)  
**Universe:** Point-in-time historical S&P 500 constituents (629 price-covered tickers; 601 SEC EDGAR CIKs; 88.0% mean daily coverage)  
**Interactive Terminal:** https://market-neutral-backtester.vercel.app

---

## Executive Summary

Student equity backtests frequently report 2.0+ Sharpe ratios by evaluating long-only picks in a bull market, using today's index constituents retroactively, ignoring short borrow costs, or aligning accounting ratios to fiscal period-end dates. When those biases are removed — enforcing **point-in-time historical S&P 500 membership**, **`t+1` execution lag**, **SEC EDGAR `filed_date` alignment** (median 36-day reporting lag), **5 bps slippage + liquidity/volatility-tiered short borrow (25 / 100 / 300 bps)**, and **exact Dollar + GICS Sector + Ex-Ante Beta neutrality** — four textbook cross-sectional anomalies produce **modest positive gross spreads (+0.75% to +3.88% CAGR) that largely compress to flat or negative net returns (-2.65% to +1.44% CAGR)** over 2015–2026.

Rather than a bug, this result reflects real institutional market structure in large-cap US equities post-2015 — and highlights four concrete lessons in portfolio construction and pod-shop risk management:

1. **Friction dominates gross spread on crowded S&P 500 factors** (1.2%–3.4%/yr drag at monthly rebalance; >10%/yr on weekly short-term reversal).
2. **Dollar-neutral is not market-neutral:** Naive dollar-neutral Low-Volatility carries a **-0.567 realized SPY beta** and loses **-9.54%/yr (-80.3% Max DD)**; adding causal ex-ante beta projection cuts beta to **-0.126** and improves net CAGR by **+903 bps/yr**.
3. **Orthogonal multi-pod blending slashes tail risk even without net alpha:** Combining negatively correlated sleeves cuts Max Drawdown nearly in half (**-42.75% → -22.43%** at fixed 2.0x gross; **-6.91%** with 10% vol targeting + drawdown circuit breaker).
4. **Drawdown circuit breakers cut crisis losses cleanly, but introduce a measurable re-risking ("cash-lock") drag** during prolonged flat regimes.

---

## 1. Baseline Empirical Results (2015–2026, Sector + Ex-Ante Beta Neutral, Monthly Rebalance)

All runs use 5 bps commission+slippage per dollar traded, tiered annualized short borrow (25 bps GC / 100 bps Warm / 300 bps HTB), 10% top/bottom deciles, 5.0% rebalance-date single-name cap, and `t+1 Close` execution.

### A. Fixed 2.0x Gross Leverage (No Vol Targeting, No Circuit Breaker)
[Open Live Comparison →](https://market-neutral-backtester.vercel.app/?strategy=pod_blend&tab=compare&sector=1&beta=1&vol=0&cb=0)

| Strategy Sleeve | Gross CAGR | Net CAGR | Ann. Vol | Gross / Net Sharpe | Max DD | Realized SPY β | 1-Way Turnover | Ann. Cost Drag | FF6 Net Alpha (NW t) |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| **12–1M Momentum** | +3.88% | **+1.24%** | 16.17% | +0.32 / **+0.16** | -42.75% | -0.019 | 9.8x | 2.57% | +0.42% (t=+0.15) |
| **ST Reversal (5d)** | +0.75% | **-2.65%** | 10.87% | +0.12 / **-0.19** | -39.68% | +0.056 | 21.9x | 3.42% | -1.86% (t=-0.57) |
| **Idiosyncratic Low-Vol** | +2.18% | **-0.51%** | 11.75% | +0.24 / **+0.02** | -30.35% | -0.126 | 7.7x | 2.67% | +0.10% (t=+0.04) |
| **SEC EDGAR PIT Quality** | -0.29% | **-1.68%** | 9.54% | +0.02 / **-0.13** | -42.63% | -0.025 | 2.9x | 1.40% | -1.76% (t=-0.76) |
| **Equal-Risk Pod Blend*** | +1.57% | **-0.91%** | **6.66%** | +0.27 / **-0.10** | **-22.43%** | **-0.030** | 10.5x | 2.47% | -1.13% (t=-0.77) |

### B. Institutional Default (10% Causal EWMA Vol Target + Drawdown Circuit Breaker -10% / -5%)
[Open Live Pod Blend →](https://market-neutral-backtester.vercel.app/?strategy=pod_blend&sector=1&beta=1&vol=1&cb=1) · [Open FF6 Attribution →](https://market-neutral-backtester.vercel.app/?strategy=pod_blend&tab=attribution&sector=1&beta=1&vol=1&cb=1)

| Strategy Sleeve | Gross CAGR | Net CAGR | Ann. Vol | Gross / Net Sharpe | Max DD | Realized SPY β | Ann. Cost Drag | FF6 Net Alpha (NW t) |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| **12–1M Momentum** | +2.71% | **+1.44%** | 7.71% | +0.38 / **+0.22** | -17.83% | -0.009 | 1.24% | +0.88% (t=+0.53) |
| **ST Reversal (5d)** | -0.04% | **-1.21%** | 3.39% | +0.00 / **-0.34** | -19.02% | +0.015 | 1.18% | -1.09% (t=-1.06) |
| **Idiosyncratic Low-Vol** | +1.14% | **-0.36%** | 6.19% | +0.21 / **-0.03** | -20.92% | -0.060 | 1.49% | -0.11% (t=-0.07) |
| **SEC EDGAR PIT Quality** | +0.49% | **-0.63%** | 7.04% | +0.11 / **-0.06** | -28.86% | -0.019 | 1.13% | -0.77% (t=-0.41) |
| **Equal-Risk Pod Blend*** | +1.23% | **+0.02%** | **2.96%** | +0.43 / **+0.02** | **-6.91%** | **-0.014** | 1.21% | -0.11% (t=-0.16) |

*\*Unnetted pod accounting: Pod Blend aggregates standalone sleeve gross returns, slippage, and borrow fees without internal cross-sleeve netting, providing a conservative upper bound on true multi-pod friction.*

**Why gross spreads compress:** Three structural forces explain the net returns honestly:
1. **Large-cap crowding & borrow/slippage tax:** In liquid S&P 500 names, published anomalies earn thin gross premia (~1%–4%/yr) that are smaller than or comparable to 120–340 bps/yr of turnover + short-borrow drag.
2. **Rapid alpha decay in Short-Term Reversal:** At weekly rebalance (93.5x one-way turnover), friction explodes to **10.57%/yr**, turning `+0.81%` gross (`t+1 Open`) / `+0.03%` gross (`t+1 Close`) into `-9.31%` / `-10.01%` net ([Open Weekly Reversal `t+1 Open` →](https://market-neutral-backtester.vercel.app/?strategy=reversal_st&rebal=weekly&exec=t1_open&sector=1&beta=1&vol=0&cb=0)). Notably, `t+1 Open` captures **+78 bps/yr more gross spread** than `t+1 Close`, empirically confirming sub-24h liquidity-reversion decay.
3. **Raw cross-sectional Quality vs. mega-cap capital intensity:** Unadjusted `GrossProfit / Assets` penalizes capital-intensive secular winners (cloud/AI capex, energy) and shows negative net alpha (`-1.76%`, `t = -0.76`) without industry-relative normalization or accruals/leverage controls.

---

## 2. Ex-Ante Beta Neutralization: Fixing Hidden Market Exposure in Low-Volatility

A common pitfall in market-neutral backtesting is equating **dollar-neutral** ($\sum w_i = 0$) with **beta-neutral**. Long low-vol / short high-vol portfolios carry massive negative structural beta even when constrained within GICS sectors:

| Low-Vol Constraint Mode (Fixed 2.0x, Monthly) | Realized SPY β | FF6 `Mkt-RF` β (NW t) | Net CAGR | Net Sharpe | Max DD | Live Link |
| :--- | :---: | :---: | :---: | :---: | :---: | :--- |
| Dollar-Neutral Only | **-0.567** | -0.392 (t=-6.01***) | -9.54% | -0.28 | -80.32% | [View →](https://market-neutral-backtester.vercel.app/?strategy=low_vol_idio&sector=0&beta=0&vol=0&cb=0) |
| Dollar + GICS Sector-Neutral | **-0.463** | -0.327 (t=-6.66***) | -7.43% | -0.31 | -68.99% | [View →](https://market-neutral-backtester.vercel.app/?strategy=low_vol_idio&sector=1&beta=0&vol=0&cb=0) |
| **Dollar + Sector + Ex-Ante Beta-Neutral** | **-0.126** | **-0.086** (t=-4.45***) | **-0.51%** | **+0.02** | **-30.35%** | [View →](https://market-neutral-backtester.vercel.app/?strategy=low_vol_idio&sector=1&beta=1&vol=0&cb=0) |

Enforcing $\hat{\beta}_t^\top w = 0$ via Vasicek-shrunk trailing 126-day betas inside our SVD-orthonormalized convex dual solver cuts realized SPY beta by **78%**, slashes Max Drawdown by **50 percentage points**, and recovers **+903 bps/yr** of net performance during a decade-long equity bull market.

---

## 3. Multi-Pod Diversification & Drawdown Circuit Breaker Dynamics

### Why Pod Blend Halves Drawdown Even Without Positive Net Alpha
Pairwise daily net return correlations across the 4 sleeves (Fixed 2.0x) show genuine structural orthogonality: **ST Reversal is negatively correlated** with Momentum (`-0.15`), Low-Vol (`-0.12`), and PIT Quality (`-0.09`), while Momentum–Quality (`+0.25`) and Momentum–Low-Vol (`+0.46`) remain moderate. Equal-risk inverse-vol blending therefore cuts annualized volatility from `9.5%–16.2%` down to `6.66%` (`2.96%` under vol targeting) and cuts Max Drawdown nearly in half (**-42.75% → -22.43%** fixed gross; **-6.91%** under institutional defaults vs. SPY **-33.72%**).

### Crisis Stress Behavior & Circuit Breaker Trade-Off (2020 COVID & 2022 Rate Hikes)

| Config (Sec+Beta Neutral) | Circuit Breaker | Full Max DD | Full Net Sharpe | 2020 COVID Net (DD) | 2022 Rates Net (DD) | Time CB Active | Live Link |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :--- |
| **Momentum (Fixed 2.0x)** | Off | -42.75% | +0.16 | +2.87% (-21.27%) | -9.27% (-12.35%) | 0.0% | [View →](https://market-neutral-backtester.vercel.app/?strategy=momentum_12_1&sector=1&beta=1&vol=0&cb=0&window=rate_hike_2022) |
| **Momentum (Fixed 2.0x)** | **On (-10%/-5%)** | **-27.76%** | **+0.16** | +1.62% (**-11.15%**) | **-4.16%** (**-6.28%**) | 88.3% | [View →](https://market-neutral-backtester.vercel.app/?strategy=momentum_12_1&sector=1&beta=1&vol=0&cb=1&window=rate_hike_2022) |
| **Pod Blend (VolTarget 10%)** | Off | -11.80% | +0.08 | +2.79% (-6.08%) | -1.21% (-4.56%) | 0.0% | [View →](https://market-neutral-backtester.vercel.app/?strategy=pod_blend&sector=1&beta=1&vol=1&cb=0) |
| **Pod Blend (VolTarget 10%)** | **On (-10%/-5%)** | **-6.91%** | +0.02 | **+2.60%** (**-3.99%**) | **-0.75%** (**-2.24%**) | 0.0%* | [View →](https://market-neutral-backtester.vercel.app/?strategy=pod_blend&sector=1&beta=1&vol=1&cb=1&window=covid_2020) |

*\*Under vol targeting + sleeve-level CB, individual sleeves de-risk before the blended pod drawdown ever breaches -10%, keeping the blended book inside -6.91% Max DD across all 12 years.*

**Key institutional trade-off:** The hysteresis circuit breaker reliably protects tail risk during regime shocks (cutting Momentum's 2020 COVID drawdown from `-21.27%` to `-11.15%` and its 2022 rate-hike loss from `-9.27%` to `-4.16%`). However, once a slow-recovering strategy crosses `-10%`, halving gross leverage to `0.5x` slows the climb back to `-5%` recovery (`65%–88%` of days spent de-risked on standalone Momentum), reducing cumulative net CAGR (`+2.52% → +1.44%` under vol targeting) — the classic **path-dependent cash-lock effect**.

---

## 4. What I Would Research Next in a Production Pod

1. **Central Risk Book (Internal Crossing) & Turnover Penalization:** Netting opposite sleeve positions before execution cuts turnover and borrow costs materially; adding an $L_1$ trade-cost penalty (`lambda * ||w - w_drift||_1`) directly inside the convex optimizer eliminates low-conviction churn near decile boundaries.
2. **Industry-Relative Quality & Earnings Drift (PEAD):** Replacing raw cross-sectional `GP / Assets` with GICS-industry-standardized composite quality (operating profitability + low accruals + conservative leverage) paired with point-in-time post-earnings announcement drift (`8-K` / `10-Q` filing surprise).
3. **Dynamic Risk-Model Neutralization:** Upgrading single-factor SPY beta neutralization to a rolling PCA / Barra-style statistical factor covariance model (neutralizing Size, Value, Momentum, and Volatility factor loadings ex-ante) and replacing binary drawdown halving with continuous drawdown-proportional risk scaling.
4. **CRSP / Delisted Return Tape Integration:** Replacing free Yahoo Finance histories with CRSP/Compustat or EODHD delisted tapes to close the audited 143-ticker delisting gap (especially in early-sample 2015–2018 history).
