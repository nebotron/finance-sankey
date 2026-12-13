import { describe, expect, it } from 'vitest';
import { benchmarkStrategies, buildHistogram, evaluatePlan, optimizeStrategy, withdrawalFraction } from './retirement';

describe('withdrawalFraction', () => {
  it('spends 1/n at zero rate and everything in the last year', () => {
    expect(withdrawalFraction(0, 25)).toBeCloseTo(0.04);
    expect(withdrawalFraction(0.03, 1)).toBe(1);
  });
});

describe('retirement plan', () => {
  const inputs = { initial: 1_000_000, years: 30, riskAversion: 4, fee: 0.001, maxChange: 0.1 };

  it('finds a non-increasing glide path that beats common rules of thumb', () => {
    const s = optimizeStrategy(inputs);
    const r = evaluatePlan(s, inputs);
    expect(s.equityEnd).toBeLessThanOrEqual(s.equityStart);
    expect(r.cohorts).toHaveLength(98);
    expect(r.overall.min).toBeGreaterThan(0);
    for (const b of benchmarkStrategies(inputs)) {
      expect(r.certaintyEquivalent).toBeGreaterThanOrEqual(b.result.certaintyEquivalent - 1e-6);
    }
  });

  it('spends the whole portfolio by the horizon, never more', () => {
    const plan = { initial: 500_000, years: 20, riskAversion: 4, fee: 0, maxChange: 0.05 };
    const r = evaluatePlan({ equityStart: 0.6, equityEnd: 0.3, curve: 1, planningRate: 0.03, bondShare: 1 }, plan);
    expect(r.firstYearMonthly * 12).toBeCloseTo(500_000 * withdrawalFraction(0.03, 20));
    for (const c of r.cohorts) {
      expect(c.monthly).toHaveLength(20);
      expect(Math.min(...c.monthly)).toBeGreaterThanOrEqual(0);
    }
  });

  it('a 0%-real, all-bills plan with no fees pays a near-constant amount', () => {
    const plan = { initial: 1_200_000, years: 10, riskAversion: 4, fee: 0, maxChange: 0 };
    const r = evaluatePlan({ equityStart: 0, equityEnd: 0, curve: 1, planningRate: 0, bondShare: 0 }, plan);
    expect(r.firstYearMonthly).toBeCloseTo(10_000);
  });
});

describe('buildHistogram', () => {
  it('uses $1k-wide buckets aligned to whole thousands', () => {
    const bins = buildHistogram([2300, 2900, 3100, 5600, 9000], 6200);
    expect(bins.map((b) => [b.from, b.to])).toEqual([
      [2000, 3000],
      [3000, 4000],
      [4000, 5000],
      [5000, 6000],
      [6000, 7000],
    ]);
    expect(bins.map((b) => b.count)).toEqual([2, 1, 0, 1, 1]);
  });
});
