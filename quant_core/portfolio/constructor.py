"""Market-neutral portfolio construction via exact convex dual projection.

Simultaneously enforces:
  1. Dollar neutrality:        1^T w = 0
  2. Sector neutrality (opt):  S^T w = 0   (neutral within every populated GICS sector)
  3. Ex-ante Beta neutrality:  beta^T w = 0 (using strictly causal Vasicek-shrunk rolling beta)
  4. Single-name weight caps:  |w_i| <= max_weight
  5. Ex-ante Volatility targeting (opt): scales target gross leverage using trailing 63d EWMA vol
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import Literal

import numpy as np
import pandas as pd
from scipy.optimize import least_squares, minimize

WeightingMode = Literal["equal", "zscore", "inv_vol"]
RebalanceFreq = Literal["daily", "weekly", "biweekly", "monthly"]


@dataclass(frozen=True)
class PortfolioConfig:
    quantile: float = 0.10  # Top 10% long / bottom 10% short
    weighting: WeightingMode = "equal"
    rebalance_freq: RebalanceFreq = "monthly"
    sector_neutral: bool = False
    beta_neutral: bool = False
    max_single_weight: float = 0.05  # 5% NAV cap per single stock
    target_gross_leverage: float = 2.0  # 100% long / 100% short = 2.0x gross
    vol_targeting: bool = False
    target_vol_ann: float = 0.10  # 10% annualized volatility target
    min_gross_leverage: float = 0.40
    max_gross_leverage: float = 3.00
    vol_lookback: int = 63
    vol_halflife: int = 21


def get_rebalance_mask(dates: pd.DatetimeIndex, freq: RebalanceFreq) -> np.ndarray:
    """Determine boolean rebalance-signal dates purely from the trading calendar (strictly causal).

    - daily:    every trading day
    - weekly:   last trading day of each ISO calendar week (or whenever next day is a new week ->
                to avoid peeking at tomorrow's calendar, use first trading day of each new week/month!)
    CRITICAL CAUSALITY NOTE:
      Checking `period[t] != period[t-1]` (first trading day of each week/month) depends ONLY on
      `date[t]` and `date[t-1]`, NEVER on `date[t+1]`! That guarantees zero calendar look-ahead
      under arbitrary date truncation.
    """
    n = len(dates)
    if n == 0:
        return np.zeros(0, dtype=bool)
    if freq == "daily":
        return np.ones(n, dtype=bool)

    mask = np.zeros(n, dtype=bool)
    mask[0] = True

    if freq == "monthly":
        ym = dates.year * 12 + dates.month
        mask[1:] = ym[1:] != ym[:-1]
    elif freq == "weekly":
        iso = dates.isocalendar()
        yw = iso.year.to_numpy() * 100 + iso.week.to_numpy()
        mask[1:] = yw[1:] != yw[:-1]
    elif freq == "biweekly":
        iso = dates.isocalendar()
        yw = iso.year.to_numpy() * 100 + iso.week.to_numpy()
        week_changes = np.where(yw[1:] != yw[:-1])[0] + 1
        mask[week_changes[::2]] = True
    else:
        raise ValueError(f"Unsupported rebalance frequency: {freq!r}")

    return mask


def _orthonormal_constraint_basis(A: np.ndarray, tol: float = 1e-10) -> np.ndarray:
    """Compute an orthonormal row basis for constraint matrix A via SVD.

    Eliminates redundant/collinear constraints (e.g., sum of sector rows == dollar row)
    and gives condition number 1.0 for rapid dual convergence.
    """
    if A.size == 0:
        return np.zeros((0, A.shape[1]), dtype=np.float64)
    _, sv, vt = np.linalg.svd(A, full_matrices=False)
    rank = int(np.sum(sv > tol * max(1.0, float(sv[0]))))
    return vt[:rank, :]


def project_box_linear(
    target_w: np.ndarray,
    A_orth: np.ndarray,
    cap: float,
    lam_init: np.ndarray | None = None,
) -> np.ndarray:
    """Exact Euclidean projection onto {w : A_orth @ w = 0, |w_i| <= cap}.

    Solves the smooth unconstrained convex dual in K = A_orth.shape[0] <= 12 multipliers:
        min_{lam}  J(lam) = -0.5 * ||w(lam) - target_w||^2 - lam^T (A_orth @ w(lam))
        where      w(lam) = clip(target_w - A_orth^T @ lam, -cap, cap)
        grad J     = -A_orth @ w(lam)
    """
    if A_orth.shape[0] == 0:
        return np.clip(target_w, -cap, cap)

    # Fast path: unconstrained analytical projection w_unc = u - A^T (A u)
    lam0 = A_orth @ target_w if lam_init is None else lam_init
    w_unc = target_w - A_orth.T @ (A_orth @ target_w)
    if np.all(np.abs(w_unc) <= cap + 1e-12):
        return np.clip(w_unc, -cap, cap)

    def _dual_obj_and_grad(lam: np.ndarray) -> tuple[float, np.ndarray]:
        z = target_w - A_orth.T @ lam
        w = np.clip(z, -cap, cap)
        diff = w - target_w
        aw = A_orth @ w
        obj = -0.5 * float(np.dot(diff, diff)) - float(np.dot(lam, aw))
        grad = -aw
        return obj, grad

    res = minimize(
        _dual_obj_and_grad,
        x0=lam0,
        method="L-BFGS-B",
        jac=True,
        options={"ftol": 0.0, "gtol": 1e-11, "maxiter": 120},
    )
    lam_star = res.x
    w_star = np.clip(target_w - A_orth.T @ lam_star, -cap, cap)

    # Fast exact active-set polish first: project any tiny residual onto strictly uncapped coordinates
    for _ in range(3):
        resid = A_orth @ w_star
        if float(np.max(np.abs(resid))) < 1e-12:
            return w_star
        free = np.abs(w_star) < (cap - 1e-9)
        if int(np.sum(free)) < A_orth.shape[0]:
            break
        A_free = A_orth[:, free]
        gram = A_free @ A_free.T
        try:
            delta_lam = np.linalg.solve(gram + 1e-14 * np.eye(gram.shape[0]), resid)
        except np.linalg.LinAlgError:
            break
        step = A_free.T @ delta_lam
        w_next = w_star.copy()
        w_next[free] -= step
        if np.all(np.abs(w_next) <= cap + 1e-12):
            w_star = np.clip(w_next, -cap, cap)
        else:
            break

    # Only if degenerate box-boundary kinks left residual > 1e-9, refine via analytical-Jacobian TRF
    if float(np.max(np.abs(A_orth @ w_star))) > 1e-9:
        def _res_fn(lam: np.ndarray) -> np.ndarray:
            return A_orth @ np.clip(target_w - A_orth.T @ lam, -cap, cap)

        def _jac_fn(lam: np.ndarray) -> np.ndarray:
            z = target_w - A_orth.T @ lam
            free_mask = (np.abs(z) < cap).astype(np.float64)
            return -(A_orth * free_mask[None, :]) @ A_orth.T

        ls = least_squares(
            _res_fn,
            x0=lam_star,
            jac=_jac_fn,
            method="trf",
            ftol=1e-14,
            xtol=1e-14,
            gtol=1e-14,
            max_nfev=80,
        )
        w_ls = np.clip(target_w - A_orth.T @ ls.x, -cap, cap)
        if float(np.max(np.abs(A_orth @ w_ls))) < float(np.max(np.abs(A_orth @ w_star))):
            w_star = w_ls

    return w_star


def _select_active_raw_weights(
    scores: np.ndarray,
    sectors: np.ndarray,
    inv_vol: np.ndarray,
    cfg: PortfolioConfig,
) -> tuple[np.ndarray, np.ndarray]:
    """Select long/short quantile candidates and build raw unit-gross target weights.

    Returns:
      - active_idx: integer indices into the eligible slice
      - raw_w: raw unit-gross weights on active_idx (sum(|raw_w|) == 1.0)
    """
    m = len(scores)
    if m < 4:
        return np.array([], dtype=int), np.array([], dtype=np.float64)

    q = float(np.clip(cfg.quantile, 0.02, 0.45))

    long_indices: list[int] = []
    short_indices: list[int] = []

    if cfg.sector_neutral:
        # Stratified quantile selection within every populated GICS sector
        unique_secs = np.unique(sectors)
        for sec in unique_secs:
            if sec == "Unknown":
                continue
            sec_idx = np.where(sectors == sec)[0]
            ns = len(sec_idx)
            if ns < 2:
                continue
            k = max(1, int(np.floor(ns * q)))
            if 2 * k > ns:
                k = ns // 2
            order = sec_idx[np.argsort(scores[sec_idx])]
            short_indices.extend(order[:k].tolist())
            long_indices.extend(order[-k:].tolist())
    else:
        k = max(2, int(np.floor(m * q)))
        if 2 * k > m:
            k = m // 2
        order = np.argsort(scores)
        short_indices = order[:k].tolist()
        long_indices = order[-k:].tolist()

    if not long_indices or not short_indices:
        return np.array([], dtype=int), np.array([], dtype=np.float64)

    active_idx = np.array(sorted(set(long_indices) | set(short_indices)), dtype=int)
    pos_map = {idx: pos for pos, idx in enumerate(active_idx)}
    raw_w = np.zeros(len(active_idx), dtype=np.float64)

    if cfg.weighting == "equal":
        for idx in long_indices:
            raw_w[pos_map[idx]] = 1.0 / len(long_indices)
        for idx in short_indices:
            raw_w[pos_map[idx]] = -1.0 / len(short_indices)
    elif cfg.weighting == "inv_vol":
        iv = np.where(np.isfinite(inv_vol) & (inv_vol > 0), inv_vol, np.nanmedian(inv_vol))
        iv = np.where(np.isfinite(iv) & (iv > 0), iv, 1.0)
        l_sum = sum(iv[idx] for idx in long_indices)
        s_sum = sum(iv[idx] for idx in short_indices)
        for idx in long_indices:
            raw_w[pos_map[idx]] = iv[idx] / l_sum
        for idx in short_indices:
            raw_w[pos_map[idx]] = -iv[idx] / s_sum
    elif cfg.weighting == "zscore":
        # Cross-sectional winsorized (+/- 3 sigma) z-scores on active longs/shorts
        act_scores = scores[active_idx]
        mu = float(np.mean(act_scores))
        sd = float(np.std(act_scores))
        z = np.clip((act_scores - mu) / max(sd, 1e-8), -3.0, 3.0)
        # Preserve sign of long/short decile membership
        for idx in long_indices:
            p = pos_map[idx]
            raw_w[p] = max(0.1, float(z[p]))
        for idx in short_indices:
            p = pos_map[idx]
            raw_w[p] = min(-0.1, float(z[p]))
        l_pos = raw_w > 0
        s_neg = raw_w < 0
        if np.any(l_pos):
            raw_w[l_pos] /= float(np.sum(raw_w[l_pos]))
        if np.any(s_neg):
            raw_w[s_neg] /= float(np.sum(np.abs(raw_w[s_neg])))
    else:
        raise ValueError(f"Unsupported weighting mode: {cfg.weighting!r}")

    gross = float(np.sum(np.abs(raw_w)))
    if gross <= 1e-12:
        return np.array([], dtype=int), np.array([], dtype=np.float64)
    raw_w /= gross
    return active_idx, raw_w


def _estimate_causal_ewma_vol(
    w_unit: np.ndarray,
    ret_window: np.ndarray,
    halflife: int = 21,
) -> float | None:
    """Compute strictly causal annualized EWMA volatility of a candidate unit-gross weight vector.

    `ret_window` has shape (W, M) covering strictly days [t - W + 1, t].
    """
    if ret_window.shape[0] < 20 or len(w_unit) == 0:
        return None
    # Replace missing trailing returns of newly eligible names with 0 only in vol estimate
    r_clean = np.where(np.isfinite(ret_window), ret_window, 0.0)
    port_r = r_clean @ w_unit  # (W,)
    if not np.all(np.isfinite(port_r)) or np.std(port_r) < 1e-10:
        return None

    # Exponentially weighted decay weights (most recent day gets highest weight)
    w_len = len(port_r)
    decay = np.log(2.0) / max(float(halflife), 1.0)
    ages = np.arange(w_len - 1, -1, -1, dtype=np.float64)
    ew = np.exp(-decay * ages)
    ew /= np.sum(ew)

    mu = float(np.dot(ew, port_r))
    var = float(np.dot(ew, (port_r - mu) ** 2))
    return float(np.sqrt(252.0 * max(var, 1e-12)))


def construct_single_day_weights(
    scores_t: np.ndarray,
    sectors_all: np.ndarray,
    betas_t: np.ndarray,
    inv_vol_t: np.ndarray,
    ret_trail: np.ndarray,
    cfg: PortfolioConfig,
    risk_scalar: float = 1.0,
) -> tuple[np.ndarray, float]:
    """Construct constrained market-neutral target weights for a single rebalance date `t`.

    All inputs represent strictly observable data <= date `t`.
    Returns:
      - full_w: (N,) target weight vector across full universe
      - est_vol_ann: ex-ante annualized volatility of the unit-gross portfolio (or NaN)
    """
    n_total = len(scores_t)
    full_w = np.zeros(n_total, dtype=np.float64)

    elig_mask = np.isfinite(scores_t)
    if cfg.beta_neutral:
        elig_mask &= np.isfinite(betas_t)
    if cfg.sector_neutral:
        elig_mask &= sectors_all != "Unknown"

    elig_idx = np.where(elig_mask)[0]
    if len(elig_idx) < 4:
        return full_w, float("nan")

    active_sub, raw_w = _select_active_raw_weights(
        scores=scores_t[elig_idx],
        sectors=sectors_all[elig_idx],
        inv_vol=inv_vol_t[elig_idx],
        cfg=cfg,
    )
    if len(active_sub) < 2:
        return full_w, float("nan")

    active_global = elig_idx[active_sub]
    m = len(active_global)

    # Build linear neutrality constraints A w = 0 on active names
    rows: list[np.ndarray] = []
    if cfg.sector_neutral:
        act_secs = sectors_all[active_global]
        for sec in np.unique(act_secs):
            ind = (act_secs == sec).astype(np.float64)
            # Only add sector row if >= 2 names (guaranteed by stratified selection)
            if np.sum(ind) >= 2:
                rows.append(ind)
        # Always include global dollar-neutrality row explicitly (SVD removes redundancy cleanly)
        rows.append(np.ones(m, dtype=np.float64))
    else:
        rows.append(np.ones(m, dtype=np.float64))

    if cfg.beta_neutral:
        b = betas_t[active_global].astype(np.float64)
        # Center/scale beta row for numerical conditioning (exact same constraint when paired with 1^T w = 0)
        b_scale = max(float(np.linalg.norm(b)), 1e-8)
        rows.append(b / b_scale)

    A = np.vstack(rows)
    A_orth = _orthonormal_constraint_basis(A)

    # Step 1: Uncapped constrained direction at unit gross leverage (used for ex-ante vol estimation)
    w_dir = project_box_linear(raw_w, A_orth, cap=10.0)
    dir_gross = float(np.sum(np.abs(w_dir)))
    if dir_gross <= 1e-10:
        return full_w, float("nan")
    w_unit = w_dir / dir_gross

    # Step 2: Determine target gross leverage (with optional ex-ante vol targeting & circuit-breaker scalar)
    est_vol = _estimate_causal_ewma_vol(
        w_unit=w_unit,
        ret_window=ret_trail[:, active_global],
        halflife=cfg.vol_halflife,
    )
    if cfg.vol_targeting and est_vol is not None and est_vol > 1e-6:
        base_gross = float(
            np.clip(
                cfg.target_vol_ann / est_vol,
                cfg.min_gross_leverage,
                cfg.max_gross_leverage,
            )
        )
    else:
        base_gross = float(cfg.target_gross_leverage)

    target_gross = max(0.0, base_gross * float(risk_scalar))
    if target_gross <= 1e-8:
        return full_w, float(est_vol if est_vol is not None else np.nan)

    # Step 3: Enforce single-name weight cap simultaneously with exact A_orth @ w = 0
    cap = float(cfg.max_single_weight)
    w_try = project_box_linear(w_unit * target_gross, A_orth, cap=cap)
    g_try = float(np.sum(np.abs(w_try)))

    # If single-name caps clipped gross exposure below target, scale alpha via 1D bisection
    # while keeping A_orth @ w = 0 and |w_i| <= cap exact at every evaluation!
    max_feasible_gross = m * cap
    desired_gross = min(target_gross, max_feasible_gross * 0.999)
    if g_try < desired_gross - 1e-4 and g_try > 1e-10:
        lo = target_gross
        hi = target_gross * 4.0
        w_hi = project_box_linear(w_unit * hi, A_orth, cap=cap)
        while float(np.sum(np.abs(w_hi))) < desired_gross and hi < target_gross * 64.0:
            hi *= 2.0
            w_hi = project_box_linear(w_unit * hi, A_orth, cap=cap)

        if float(np.sum(np.abs(w_hi))) <= desired_gross:
            w_final = w_hi
        else:
            w_final = w_try
            for _ in range(14):
                mid = 0.5 * (lo + hi)
                w_mid = project_box_linear(w_unit * mid, A_orth, cap=cap)
                g_mid = float(np.sum(np.abs(w_mid)))
                w_final = w_mid
                if abs(g_mid - desired_gross) < 1e-4:
                    break
                if g_mid < desired_gross:
                    lo = mid
                else:
                    hi = mid
    else:
        w_final = w_try

    full_w[active_global] = w_final
    return full_w, float(est_vol if est_vol is not None else np.nan)
