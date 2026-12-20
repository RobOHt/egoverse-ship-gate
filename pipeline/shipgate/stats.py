"""Intervals, agreement, paired tests and the ship decision.

Every interval returned here carries the name of its method, which the export copies into the
``Interval.method`` field of the data contract.
"""
from __future__ import annotations

import math
from dataclasses import dataclass

import numpy as np
from scipy.stats import beta, binom, norm


@dataclass(frozen=True)
class Interval:
    rate: float
    lo: float
    hi: float
    method: str

    def to_json(self) -> dict:
        return {"rate": self.rate, "ciLow": self.lo, "ciHigh": self.hi, "method": self.method}


# ------------------------------------------------------------------------------------ intervals
def wilson(k: int, n: int, conf: float = 0.95) -> Interval:
    """Two-sided Wilson score interval."""
    if n <= 0:
        return Interval(float("nan"), float("nan"), float("nan"), "wilson")
    z = norm.ppf(1 - (1 - conf) / 2)
    p = k / n
    den = 1 + z * z / n
    c = (p + z * z / (2 * n)) / den
    hw = z * math.sqrt(p * (1 - p) / n + z * z / (4 * n * n)) / den
    return Interval(p, max(0.0, c - hw), min(1.0, c + hw), "wilson")


def wilson_upper(k: int, n: int, conf: float = 0.95) -> float:
    """One-sided Wilson upper bound at ``conf`` (z = 1.645 at 95%)."""
    if n <= 0:
        return 1.0
    z = norm.ppf(conf)
    p = k / n
    den = 1 + z * z / n
    c = (p + z * z / (2 * n)) / den
    hw = z * math.sqrt(p * (1 - p) / n + z * z / (4 * n * n)) / den
    return min(1.0, c + hw)


def clopper_pearson(k: int, n: int, conf: float = 0.95) -> Interval:
    """Exact (Clopper-Pearson) two-sided interval, used for small audit samples."""
    if n <= 0:
        return Interval(float("nan"), float("nan"), float("nan"), "clopper-pearson")
    a = 1 - conf
    lo = 0.0 if k == 0 else float(beta.ppf(a / 2, k, n - k + 1))
    hi = 1.0 if k == n else float(beta.ppf(1 - a / 2, k + 1, n - k))
    return Interval(k / n, lo, hi, "clopper-pearson")


def bootstrap_mean(x: np.ndarray, reps: int = 2000, seed: int = 0, conf: float = 0.95) -> tuple[float, float]:
    rng = np.random.default_rng(seed)
    x = np.asarray(x, float)
    idx = rng.integers(0, len(x), size=(reps, len(x)))
    m = x[idx].mean(axis=1)
    return float(np.quantile(m, (1 - conf) / 2)), float(np.quantile(m, 1 - (1 - conf) / 2))


# ------------------------------------------------------------------------------------ agreement
def cohen_kappa(a: list, b: list) -> float:
    """Cohen's kappa for two raters over the same items. NaN when chance agreement is 1."""
    a, b = list(a), list(b)
    n = len(a)
    if n == 0 or n != len(b):
        return float("nan")
    cats = sorted(set(a) | set(b), key=str)
    po = sum(x == y for x, y in zip(a, b)) / n
    pe = sum((a.count(c) / n) * (b.count(c) / n) for c in cats)
    if pe >= 1.0:
        return float("nan")
    return (po - pe) / (1 - pe)


def kappa_bootstrap_ci(a: list, b: list, reps: int = 2000, seed: int = 0,
                       conf: float = 0.95) -> tuple[float, float]:
    """Percentile bootstrap over items. Resamples where kappa is undefined are skipped."""
    a, b = np.asarray(a, dtype=object), np.asarray(b, dtype=object)
    n = len(a)
    if n == 0:
        return float("nan"), float("nan")
    rng = np.random.default_rng(seed)
    vals = []
    for _ in range(reps):
        i = rng.integers(0, n, n)
        k = cohen_kappa(list(a[i]), list(b[i]))
        if not math.isnan(k):
            vals.append(k)
    if not vals:
        return float("nan"), float("nan")
    return float(np.quantile(vals, (1 - conf) / 2)), float(np.quantile(vals, 1 - (1 - conf) / 2))


# ------------------------------------------------------------------------------------ paired test
def mcnemar_exact(a_only: int, b_only: int) -> float:
    """Two-sided exact McNemar test on the discordant pairs (binomial with p = 0.5)."""
    n = a_only + b_only
    if n == 0:
        return 1.0
    return float(min(1.0, 2 * binom.cdf(min(a_only, b_only), n, 0.5)))


# ------------------------------------------------------------------------------------ decisions
def decide(k: int, n: int, max_rate: float, conf: float) -> tuple[float, str]:
    """Ship when the one-sided Wilson upper bound of the critical rate is at or below the limit."""
    ub = wilson_upper(k, n, conf)
    return ub, ("ship" if ub <= max_rate + 1e-12 else "no-ship")


def flip_probability(flags: np.ndarray, max_rate: float, conf: float, reps: int = 10_000,
                     seed: int = 0) -> float:
    """Share of bootstrap resamples of the batch (with replacement) whose decision differs from the
    observed one."""
    flags = np.asarray(flags, int)
    n = len(flags)
    if n == 0:
        return float("nan")
    observed = decide(int(flags.sum()), n, max_rate, conf)[1]
    rng = np.random.default_rng(seed)
    counts = flags[rng.integers(0, n, size=(reps, n))].sum(axis=1)
    cache: dict[int, str] = {}
    flips = 0
    for c in counts.tolist():
        if c not in cache:
            cache[c] = decide(c, n, max_rate, conf)[1]
        flips += cache[c] != observed
    return flips / reps


def expected_upper(p: float, n: int, conf: float) -> float:
    """E[one-sided Wilson upper bound] when K ~ Binomial(n, p)."""
    k = np.arange(n + 1)
    pmf = binom.pmf(k, n, p)
    z = norm.ppf(conf)
    ph = k / n
    den = 1 + z * z / n
    c = (ph + z * z / (2 * n)) / den
    hw = z * np.sqrt(ph * (1 - ph) / n + z * z / (4 * n * n)) / den
    return float(np.sum(pmf * np.minimum(1.0, c + hw)))


def sample_size(p: float, limit: float, conf: float, n_max: int = 20_000) -> int | None:
    """Smallest n whose expected one-sided upper bound is at or below ``limit`` for true rate p."""
    if p >= limit:
        return None
    lo, hi = 1, n_max
    if expected_upper(p, hi, conf) > limit:
        return None
    # the expectation decreases in n; bisect, then step down to make sure no smaller n qualifies
    while lo < hi:
        mid = (lo + hi) // 2
        if expected_upper(p, mid, conf) <= limit:
            hi = mid
        else:
            lo = mid + 1
    n = lo
    while n > 1 and expected_upper(p, n - 1, conf) <= limit:
        n -= 1
    return n
