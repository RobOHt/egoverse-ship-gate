import { describe, expect, it } from "vitest";
import {
  betaIncReg,
  binomCdf,
  binomPmf,
  clopperPearson,
  clopperPearsonUpper,
  cohenKappa,
  decide,
  flipProbabilityBootstrap,
  flipProbabilityExact,
  inferDenominator,
  kappaWithBootstrap,
  logGamma,
  mcnemarExact,
  normalQuantile,
  sampleSizeFor,
  shipThreshold,
  wilson,
  wilsonUpper,
} from "./stats";

describe("normal quantile", () => {
  it("matches standard table values", () => {
    expect(normalQuantile(0.5)).toBeCloseTo(0, 12);
    expect(normalQuantile(0.975)).toBeCloseTo(1.959963985, 8);
    expect(normalQuantile(0.95)).toBeCloseTo(1.644853627, 8);
    expect(normalQuantile(0.995)).toBeCloseTo(2.575829304, 8);
    expect(normalQuantile(0.001)).toBeCloseTo(-3.090232306, 7);
    expect(normalQuantile(0.025)).toBeCloseTo(-1.959963985, 8);
  });
  it("handles the edges", () => {
    expect(normalQuantile(0)).toBe(-Infinity);
    expect(normalQuantile(1)).toBe(Infinity);
    expect(normalQuantile(1.5)).toBeNaN();
  });
});

describe("gamma and beta", () => {
  it("logGamma matches factorials", () => {
    expect(Math.exp(logGamma(5))).toBeCloseTo(24, 9);
    expect(Math.exp(logGamma(11))).toBeCloseTo(3628800, 3);
    expect(logGamma(0.5)).toBeCloseTo(Math.log(Math.sqrt(Math.PI)), 12);
  });
  it("regularized incomplete beta has closed forms for small parameters", () => {
    // I_x(1, b) = 1 - (1 - x)^b and I_x(a, 1) = x^a
    expect(betaIncReg(1, 5, 0.3)).toBeCloseTo(1 - 0.7 ** 5, 12);
    expect(betaIncReg(4, 1, 0.6)).toBeCloseTo(0.6 ** 4, 12);
    expect(betaIncReg(2, 3, 0)).toBe(0);
    expect(betaIncReg(2, 3, 1)).toBe(1);
  });
});

describe("binomial", () => {
  it("pmf sums to one and matches a hand value", () => {
    let s = 0;
    for (let k = 0; k <= 20; k++) s += binomPmf(k, 20, 0.3);
    expect(s).toBeCloseTo(1, 12);
    expect(binomPmf(2, 4, 0.5)).toBeCloseTo(6 / 16, 12);
  });
  it("cdf handles the edges", () => {
    expect(binomCdf(-1, 10, 0.5)).toBe(0);
    expect(binomCdf(10, 10, 0.5)).toBe(1);
    expect(binomCdf(0, 10, 0.5)).toBeCloseTo(1 / 1024, 15);
  });
});

describe("Wilson interval", () => {
  it("reproduces the research batch, 22 of 153 gives 9.7% to 20.8%", () => {
    const w = wilson(22, 153);
    expect(w.method).toBe("wilson");
    expect(w.rate).toBeCloseTo(0.1438, 4);
    expect(w.ciLow).toBeCloseTo(0.097, 3);
    expect(w.ciHigh).toBeCloseTo(0.208, 3);
  });
  it("reproduces the placeholder head pose rate, 20 of 296 gives 4.4% to 10.2%", () => {
    const w = wilson(20, 296);
    expect(w.ciLow).toBeCloseTo(0.044, 3);
    expect(w.ciHigh).toBeCloseTo(0.102, 3);
  });
  it("matches the closed form at zero", () => {
    // k = 0 gives an upper bound of z^2 / (n + z^2)
    const z = normalQuantile(0.975);
    const w = wilson(0, 50);
    expect(w.ciLow).toBe(0);
    expect(w.ciHigh).toBeCloseTo((z * z) / (50 + z * z), 12);
  });
  it("is undefined for an empty sample", () => {
    const w = wilson(0, 0);
    expect(w.rate).toBeNaN();
    expect([w.ciLow, w.ciHigh]).toEqual([0, 1]);
  });
  it("one-sided upper bound sits inside the two-sided 90% upper bound and matches z = 1.645", () => {
    const up = wilsonUpper(22, 153, 0.95);
    expect(up).toBeCloseTo(wilson(22, 153, 0.9).ciHigh, 12);
    expect(up).toBeCloseTo(0.19664468, 7); // scipy
    const z = normalQuantile(0.95);
    expect(wilsonUpper(0, 59, 0.95)).toBeCloseTo((z * z) / (59 + z * z), 12);
    expect(wilsonUpper(5, 5)).toBe(1);
  });
});

describe("Clopper-Pearson interval", () => {
  it("matches R binom.test(3, 10)", () => {
    const cp = clopperPearson(3, 10);
    expect(cp.method).toBe("clopper-pearson");
    expect(cp.ciLow).toBeCloseTo(0.06673951, 7);
    expect(cp.ciHigh).toBeCloseTo(0.65245285, 7); // scipy beta.ppf(0.975, 4, 7)
  });
  it("gives the research audit floor, 5 of 5 has a lower bound of 48%", () => {
    const cp = clopperPearson(5, 5);
    expect(cp.ciLow).toBeCloseTo(0.025 ** (1 / 5), 9);
    expect(cp.ciLow).toBeCloseTo(0.478, 3);
    expect(cp.ciHigh).toBe(1);
  });
  it("has closed forms at zero", () => {
    expect(clopperPearson(0, 10).ciHigh).toBeCloseTo(1 - 0.025 ** (1 / 10), 9);
    expect(clopperPearsonUpper(0, 10, 0.95)).toBeCloseTo(1 - 0.05 ** (1 / 10), 9);
  });
  it("satisfies the defining tail equations", () => {
    const k = 27;
    const n = 30;
    const cp = clopperPearson(k, n);
    // P(X >= k | ciLow) = 0.025 and P(X <= k | ciHigh) = 0.025
    expect(1 - binomCdf(k - 1, n, cp.ciLow)).toBeCloseTo(0.025, 8);
    expect(binomCdf(k, n, cp.ciHigh)).toBeCloseTo(0.025, 8);
  });
});

describe("Cohen's kappa", () => {
  it("matches the textbook 2x2 example (kappa = 0.4)", () => {
    // yes/yes 20, yes/no 5, no/yes 10, no/no 15
    const a = [...Array(25).fill("yes"), ...Array(25).fill("no")];
    const b = [...Array(20).fill("yes"), ...Array(5).fill("no"), ...Array(10).fill("yes"), ...Array(15).fill("no")];
    expect(cohenKappa(a, b)).toBeCloseTo(0.4, 12);
  });
  it("is 1 for perfect agreement and NaN when undefined", () => {
    expect(cohenKappa([true, false, true], [true, false, true])).toBe(1);
    expect(cohenKappa([true, true], [true, true])).toBeNaN();
    expect(cohenKappa([], [])).toBeNaN();
  });
  it("is negative for systematic disagreement", () => {
    expect(cohenKappa([true, false, true, false], [false, true, false, true])).toBe(-1);
  });
  it("throws when raters label different items", () => {
    expect(() => cohenKappa([1], [1, 2])).toThrow();
  });
  it("bootstrap CI brackets the point estimate and is deterministic", () => {
    const a = [...Array(25).fill("yes"), ...Array(25).fill("no")];
    const b = [...Array(20).fill("yes"), ...Array(5).fill("no"), ...Array(10).fill("yes"), ...Array(15).fill("no")];
    const r1 = kappaWithBootstrap(a, b, { reps: 1000, seed: 3 });
    const r2 = kappaWithBootstrap(a, b, { reps: 1000, seed: 3 });
    expect(r1).toEqual(r2);
    expect(r1.ciLow).toBeLessThan(r1.kappa);
    expect(r1.ciHigh).toBeGreaterThan(r1.kappa);
    expect(r1.ciLow).toBeGreaterThan(0.1);
    expect(r1.ciHigh).toBeLessThan(0.7);
  });
});

describe("McNemar exact test", () => {
  it("matches hand computations", () => {
    // 2 * P(X <= 2), X ~ Bin(12, 0.5) = 2 * 79 / 4096
    expect(mcnemarExact(2, 10)).toBeCloseTo((2 * 79) / 4096, 12);
    expect(mcnemarExact(0, 24)).toBeCloseTo(2 * 0.5 ** 24, 15);
    expect(mcnemarExact(5, 5)).toBe(1);
    expect(mcnemarExact(0, 0)).toBe(1);
  });
});

describe("ship rule", () => {
  it("the research batch is a no-ship against a 5% limit", () => {
    const d = decide(22, 153, 0.05, 0.95);
    expect(d.decision).toBe("no-ship");
    expect(d.upperBound).toBeCloseTo(0.1966, 4);
    expect(d.interval.ciLow).toBeCloseTo(0.097, 3);
  });
  it("ships when the upper bound is at or below the limit", () => {
    expect(decide(2, 153, 0.05, 0.95).decision).toBe("ship");
    expect(decide(4, 153, 0.05, 0.95).decision).toBe("no-ship");
    // a looser limit flips the research batch
    expect(decide(22, 153, 0.2, 0.95).decision).toBe("ship");
    // a stricter confidence tightens it again
    expect(decide(22, 153, 0.2, 0.99).decision).toBe("no-ship");
  });
  it("finds the largest count that still ships", () => {
    const t = shipThreshold(153, 0.05, 0.95);
    expect(t).toBe(3);
    expect(decide(t, 153, 0.05, 0.95).decision).toBe("ship");
    expect(decide(t + 1, 153, 0.05, 0.95).decision).toBe("no-ship");
    // a batch too small to ever ship
    expect(shipThreshold(10, 0.05, 0.95)).toBe(-1);
  });
});

describe("decision stability", () => {
  it("exact flip probability agrees with a 10,000 draw bootstrap", () => {
    for (const [k, n] of [
      [2, 141],
      [3, 153],
      [22, 153],
    ] as const) {
      const exact = flipProbabilityExact(k, n, 0.05, 0.95);
      const boot = flipProbabilityBootstrap(k, n, 0.05, 0.95, 10000, 5);
      expect(Math.abs(exact - boot)).toBeLessThan(0.015);
    }
  });
  it("is near zero far from the limit and large near it", () => {
    expect(flipProbabilityExact(22, 153, 0.05, 0.95)).toBeLessThan(1e-6);
    expect(flipProbabilityExact(3, 153, 0.05, 0.95)).toBeGreaterThan(0.3);
  });
});

describe("sample size planning", () => {
  it("finds the smallest n whose expected upper bound clears the limit", () => {
    for (const p of [0.01, 0.02, 0.03, 0.04]) {
      const n = sampleSizeFor(p, 0.05, 0.95);
      expect(Number.isFinite(n)).toBe(true);
      expect(wilsonUpper(p * n, n, 0.95)).toBeLessThanOrEqual(0.05);
      expect(wilsonUpper(p * (n - 1), n - 1, 0.95)).toBeGreaterThan(0.05);
    }
  });
  it("grows as the true rate approaches the limit", () => {
    const ns = [0.01, 0.02, 0.03, 0.04].map((p) => sampleSizeFor(p, 0.05, 0.95));
    for (let i = 1; i < ns.length; i++) expect(ns[i]).toBeGreaterThan(ns[i - 1]);
    expect(sampleSizeFor(0.05, 0.05, 0.95)).toBe(Infinity);
  });
});

describe("denominator inference", () => {
  it("recovers n from a published Wilson interval", () => {
    expect(inferDenominator(2, wilson(2, 141), 153)).toBe(141);
    expect(inferDenominator(0, wilson(0, 120), 153)).toBe(120);
    expect(inferDenominator(22, wilson(22, 153), 153)).toBe(153);
  });
  it("returns null for other methods", () => {
    expect(inferDenominator(2, clopperPearson(2, 141), 153)).toBeNull();
  });
});
