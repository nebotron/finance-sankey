"""Retirement glide-path x withdrawal-strategy search, maximizing the 5th
percentile (p5) of real monthly withdrawals.

All figures are real (inflation-adjusted) dollars for a $1,000,000 portfolio
over a fixed 30-year (360-month) horizon. Monthly rebalancing, no fees/taxes.

Data: Robert Shiller's monthly US data (1871-), real S&P total return and real
10-year Treasury total return. Downloaded on first run into ./data (gitignored).
"""
from __future__ import annotations

import itertools
import json
import os
import sys
import urllib.request
from dataclasses import dataclass

import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__))
DATA_DIR = os.path.join(HERE, "data")
SHILLER_URL = ("https://img1.wsimg.com/blobby/go/e5e77e0b-59d1-44d9-ab25-4763ac982e53/"
               "downloads/ie_data.xls")
P0 = 1_000_000.0
M = 360  # months


# --------------------------------------------------------------------------- data
def load_returns():
    cache = os.path.join(DATA_DIR, "returns.npz")
    if os.path.exists(cache):
        z = np.load(cache)
        return z["stk"], z["bnd"], z["dates"]
    import pandas as pd
    os.makedirs(DATA_DIR, exist_ok=True)
    xls = os.path.join(DATA_DIR, "ie_data.xls")
    if not os.path.exists(xls):
        urllib.request.urlretrieve(SHILLER_URL, xls)
    d = pd.read_excel(xls, sheet_name="Data", header=None, skiprows=8)
    d = d[pd.to_numeric(d[0], errors="coerce").notna()]
    s = d[9].astype(float).values    # real total-return stock price index
    b = d[18].astype(float).values   # real total bond return index (10y)
    rs, rb = s[1:] / s[:-1] - 1, b[1:] / b[:-1] - 1
    ok = ~np.isnan(rs) & ~np.isnan(rb)
    dates = d[0].astype(float).values[1:][ok]
    np.savez(cache, stk=rs[ok], bnd=rb[ok], dates=dates)
    return rs[ok], rb[ok], dates


def bootstrap(rs, rb, n, mean_block, seed, stock_haircut=0.0, bond_haircut=0.0):
    """Stationary (Politis-Romano) block bootstrap of joint monthly returns.
    Haircuts are annual log-return reductions (e.g. 0.02 = -2%/yr)."""
    rng = np.random.default_rng(seed)
    N = len(rs)
    idx = np.empty((n, M), dtype=np.int64)
    idx[:, 0] = rng.integers(0, N, n)
    jump = rng.random((n, M)) < 1.0 / mean_block
    rnd = rng.integers(0, N, (n, M))
    for t in range(1, M):
        idx[:, t] = np.where(jump[:, t], rnd[:, t], (idx[:, t - 1] + 1) % N)
    S = np.exp(np.log1p(rs[idx]) - stock_haircut / 12) - 1
    B = np.exp(np.log1p(rb[idx]) - bond_haircut / 12) - 1
    return S, B


def historical(rs, rb):
    """All overlapping 30-year windows (start months 1871..1994)."""
    N = len(rs)
    starts = np.arange(0, N - M + 1)
    idx = starts[:, None] + np.arange(M)[None, :]
    return rs[idx], rb[idx]


# --------------------------------------------------------------------- glide paths
def glide(e0, e1, kind="linear", knee_years=10, e_mid=None):
    t = np.arange(M) / (M - 1)
    if kind == "linear":
        return e0 + (e1 - e0) * t
    if kind == "vshape":  # e0 -> e_mid at knee, -> e1 at end (bond tent)
        k = knee_years * 12
        m = np.arange(M)
        return np.where(m < k, e0 + (e_mid - e0) * m / k,
                        e_mid + (e1 - e_mid) * (m - k) / (M - 1 - k))
    raise ValueError(kind)


def glide_grid(step=0.1):
    lv = np.round(np.arange(0, 1 + 1e-9, step), 2)
    out = [("lin", float(a), float(b), glide(a, b)) for a in lv for b in lv]
    return out


# ------------------------------------------------------------------- annuity math
def pmt(rate_annual, n_months):
    """Level monthly payment per $1 over n months at a real annual rate."""
    r = (1 + rate_annual) ** (1 / 12) - 1
    n = np.asarray(n_months, dtype=float)
    if abs(r) < 1e-12:
        return 1.0 / n
    return r / (1 - (1 + r) ** (-n))


# --------------------------------------------------------------------- strategies
# Each strategy is simulated for a vector of parameter values at once.
# W shape: (n_params, n_paths, M) of withdrawals per $1 of starting risky assets.

def simulate(S, B, w, strategy, params):
    params = np.asarray(params, dtype=float)[:, None]          # (P,1)
    n = S.shape[0]
    R = w[None, :] * S + (1 - w[None, :]) * B                  # (n, M)
    bal = np.ones((params.shape[0], n))
    W = np.zeros((params.shape[0], n, M))
    prev = None
    init_rate = None
    for t in range(M):
        rem = M - t
        if strategy == "constant":           # fixed real $ = param * P0 / yr
            wd = np.broadcast_to(params / 12, bal.shape)
        elif strategy == "percent":          # param * balance / yr
            wd = bal * params / 12
        elif strategy == "amortize":         # VPW-style: PMT at assumed real rate
            wd = bal * pmt_vec(params, rem)
        elif strategy == "amortize_smooth":  # annual reset, cap cuts at 5%/raises 10%
            if t % 12 == 0:
                target = bal * pmt_vec(params, rem)
                wd = target if prev is None else np.clip(target, prev * 0.95, prev * 1.10)
                prev = wd
            wd = prev
        elif strategy == "guardrails":       # Guyton-Klinger style, real terms
            if t == 0:
                prev = np.broadcast_to(params / 12, bal.shape).copy()
                init_rate = params
            elif t % 12 == 0:
                cur = prev * 12 / np.maximum(bal, 1e-12)
                cut = (cur > init_rate * 1.2) & (rem > 180)
                raise_ = cur < init_rate * 0.8
                prev = np.where(cut, prev * 0.9, np.where(raise_, prev * 1.1, prev))
            wd = prev
        else:
            raise ValueError(strategy)
        wd = np.minimum(wd, bal)
        W[:, :, t] = wd
        bal = (bal - wd) * (1 + R[None, :, t])
    return W, bal


_pmt_cache: dict = {}


def pmt_vec(rates, rem):
    key = (rates.tobytes(), rem)
    v = _pmt_cache.get(key)
    if v is None:
        v = np.array([[pmt(r, rem)] for r in rates.ravel()])
        _pmt_cache[key] = v
    return v


STRATS = {
    "constant": np.round(np.arange(0.025, 0.0501, 0.0025), 4),
    "percent": np.round(np.arange(0.03, 0.0701, 0.005), 4),
    "amortize": np.round(np.arange(-0.01, 0.0501, 0.005), 4),
    "amortize_smooth": np.round(np.arange(-0.01, 0.0501, 0.005), 4),
    "guardrails": np.round(np.arange(0.03, 0.0601, 0.0025), 4),
}
LADDER_FRACS = [0.0, 0.25, 0.5, 0.75, 1.0]


def metrics(Wtot):
    """Wtot: (n_paths, M) monthly $ withdrawals."""
    return {
        "p5_month": float(np.percentile(Wtot, 5)),
        "p5_pathmin": float(np.percentile(Wtot.min(axis=1), 5)),
        "median_month": float(np.median(Wtot)),
        "mean_month": float(Wtot.mean()),
        "p95_month": float(np.percentile(Wtot, 95)),
    }


def combine(Wrisky, frac, tips):
    ladder = P0 * frac * pmt(tips, M)
    return ladder + (1 - frac) * P0 * Wrisky


@dataclass
class Result:
    strategy: str
    param: float
    e0: float
    e1: float
    frac: float
    m: dict


def search(S, B, tips, glides, fracs=LADDER_FRACS):
    results = []
    for (_, e0, e1, w) in glides:
        for strat, grid in STRATS.items():
            W, _ = simulate(S, B, w, strat, grid)
            for i, p in enumerate(grid):
                for f in fracs:
                    if f == 1.0 and (strat, p, e0, e1) != ("amortize", grid[0], 0.0, 0.0):
                        continue  # pure ladder: risky part irrelevant, record once
                    Wt = combine(W[i], f, tips)
                    results.append(Result(strat, float(p), e0, e1, f, {
                        "p5_month": float(np.percentile(Wt, 5)),
                        "p5_pathmin": float(np.percentile(Wt.min(axis=1), 5)),
                        "median_month": float(np.median(Wt))}))
    return results


def evaluate(S, B, r: Result, tips):
    w = glide(r.e0, r.e1)
    W, bal = simulate(S, B, w, r.strategy, [r.param])
    Wt = combine(W[0], r.frac, tips)
    m = metrics(Wt)
    m["p50_bequest"] = float(np.median(bal[0]) * (1 - r.frac) * P0)
    m["p_depleted"] = float(np.mean(bal[0] < 1e-9))
    return m
