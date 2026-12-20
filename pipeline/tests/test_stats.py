"""Unit tests for shipgate.stats."""
from __future__ import annotations

import math

import numpy as np
import pytest

from shipgate import stats


def test_wilson_bounds_and_extremes():
    iv0 = stats.wilson(0, 100)
    assert iv0.method == "wilson"
    assert iv0.rate == 0.0
    assert math.isclose(iv0.lo, 0.0, abs_tol=1e-12)
    assert 0.0 < iv0.hi < 0.05

    iv1 = stats.wilson(100, 100)
    assert iv1.rate == 1.0
    assert 0.95 < iv1.lo < 1.0
    assert iv1.hi == 1.0

    iv_mid = stats.wilson(22, 153)
    assert math.isclose(iv_mid.rate, 22 / 153, rel_tol=1e-9)
    assert iv_mid.lo < iv_mid.rate < iv_mid.hi
    assert iv_mid.to_json()["method"] == "wilson"

    iv_empty = stats.wilson(0, 0)
    assert math.isnan(iv_empty.rate)


def test_clopper_pearson_exact_and_monotonic():
    iv0 = stats.clopper_pearson(0, 20)
    assert iv0.method == "clopper-pearson"
    assert iv0.lo == 0.0
    assert math.isclose(iv0.hi, 1 - 0.025 ** (1 / 20), rel_tol=1e-6)

    iv1 = stats.clopper_pearson(20, 20)
    assert iv1.hi == 1.0
    assert math.isclose(iv1.lo, 0.025 ** (1 / 20), rel_tol=1e-6)

    iv = stats.clopper_pearson(15, 20)
    assert iv.lo < iv.rate < iv.hi
    # Exact Clopper-Pearson is conservative relative to Wilson on small n
    w = stats.wilson(15, 20)
    assert iv.lo <= w.lo + 1e-6 and iv.hi >= w.hi - 1e-6


def test_decide_and_flip_probability():
    ub_ship, dec_ship = stats.decide(0, 100, 0.05, 0.95)
    assert dec_ship == "ship"
    assert ub_ship <= 0.05

    ub_no, dec_no = stats.decide(22, 153, 0.05, 0.95)
    assert dec_no == "no-ship"
    assert ub_no > 0.05

    # Clearly no-ship batch has very low flip probability
    flags_bad = np.array([1] * 25 + [0] * 75)
    assert stats.flip_probability(flags_bad, 0.05, 0.95, reps=2000, seed=42) < 0.01

    # Borderline batch has nonzero flip probability
    flags_border = np.array([1] * 3 + [0] * 147)
    fp = stats.flip_probability(flags_border, 0.05, 0.95, reps=2000, seed=42)
    assert 0.0 < fp < 1.0


def test_cohen_kappa_and_bootstrap_ci():
    a = [True, True, True, False, False, False, True, False]
    assert math.isclose(stats.cohen_kappa(a, a), 1.0, abs_tol=1e-12)

    # All-same ratings have pe = 1 -> NaN
    assert math.isnan(stats.cohen_kappa([True] * 5, [True] * 5))

    # Partial agreement
    x = [True] * 15 + [False] * 15
    y = [True] * 13 + [False] * 2 + [True] * 1 + [False] * 14
    k = stats.cohen_kappa(x, y)
    assert 0.6 < k < 0.95
    lo, hi = stats.kappa_bootstrap_ci(x, y, reps=500, seed=7)
    assert lo <= k <= hi


def test_mcnemar_exact():
    assert stats.mcnemar_exact(0, 0) == 1.0
    assert stats.mcnemar_exact(5, 5) == 1.0
    assert stats.mcnemar_exact(0, 10) < 0.003
    assert math.isclose(stats.mcnemar_exact(0, 10), stats.mcnemar_exact(10, 0), rel_tol=1e-12)


def test_sample_size_planning():
    assert stats.sample_size(0.05, 0.05, 0.95) is None
    assert stats.sample_size(0.06, 0.05, 0.95) is None
    ns = [stats.sample_size(p, 0.05, 0.95) for p in (0.01, 0.02, 0.03, 0.04)]
    assert all(n is not None and n > 0 for n in ns)
    # Needed sample size strictly increases as true rate approaches the limit
    assert ns[0] < ns[1] < ns[2] < ns[3]
    for p, n in zip((0.01, 0.02, 0.03, 0.04), ns):
        assert stats.expected_upper(p, n, 0.95) <= 0.05
        if n > 1:
            assert stats.expected_upper(p, n - 1, 0.95) > 0.05
