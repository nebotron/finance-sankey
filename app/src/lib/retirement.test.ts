import { describe, expect, it } from 'vitest';
import { averageRealReturn, benchmarkStrategies, buildHistogram, evaluatePlan, optimizeForRisk, vanguardGlide, vanguardStrategy, withdrawalFraction } from './retirement';

describe('withdrawalFraction', () => {
  it('spends 1/n at zero rate and everything in the last year', () => {
    expect(withdrawalFraction(0, 25)).toBeCloseTo(0.04);
    expect(withdrawalFraction(0.03, 1)).toBe(1);
  });
});

describe('Vanguard glide path', () => {
  it('follows the fund by age: 90% until 40, 50% at 65, 30% from 72', () => {
    const g = vanguardGlide(60, 35);
    expect(g[0]).toBeCloseTo(0.9);
    expect(g[5]).toBeCloseTo(0.9);
    expect(g[30]).toBeCloseTo(0.5);
    expect(g[37]).toBeCloseTo(0.3);
    expect(g[59]).toBeCloseTo(0.3);
    expect(vanguardGlide(1, 52.5)[0]).toBeCloseTo(0.7);
  });

  it('starts at 50% stocks at 65, reaches 30% after seven years, then holds', () => {
    const g = vanguardGlide(30);
    expect(g).toHaveLength(30);
    expect(g[0]).toBeCloseTo(0.5);
    expect(g[7]).toBeCloseTo(0.3);
    expect(g[29]).toBeCloseTo(0.3);
    for (let t = 1; t < g.length; t++) expect(g[t]).toBeLessThanOrEqual(g[t - 1] + 1e-12);
  });
});

describe('retirement plan', () => {
  const inputs = { initial: 1_000_000, years: 30, fee: 0.0008 };

  it('uses the glide path\'s own average real return as the planning rate', () => {
    const s = vanguardStrategy(inputs);
    expect(s.planningRate).toBeCloseTo(averageRealReturn({ glide: s.glide, bondShare: s.bondShare }, inputs.fee));
    expect(s.planningRate).toBeGreaterThan(0.01);
    expect(s.planningRate).toBeLessThan(0.06);
    const r = evaluatePlan(s, inputs);
    expect(r.cohorts).toHaveLength(98);
    expect(r.overall.min).toBeGreaterThan(0);
    expect(benchmarkStrategies(inputs)).toHaveLength(3);
  });

  it('spends the whole portfolio by the horizon, never more', () => {
    const plan = { initial: 500_000, years: 20, fee: 0 };
    const r = evaluatePlan({ glide: vanguardGlide(20), planningRate: 0.03, bondShare: 1 }, plan);
    expect(r.firstYearMonthly * 12).toBeCloseTo(500_000 * withdrawalFraction(0.03, 20));
    for (const c of r.cohorts) {
      expect(c.monthly).toHaveLength(20);
      expect(Math.min(...c.monthly)).toBeGreaterThanOrEqual(0);
    }
  });

  it('a 0%-real, all-bills plan with no fees pays a near-constant amount', () => {
    const plan = { initial: 1_200_000, years: 10, fee: 0 };
    const r = evaluatePlan({ glide: Array(10).fill(0), planningRate: 0, bondShare: 0 }, plan);
    expect(r.firstYearMonthly).toBeCloseTo(10_000);
  });
});

describe('optimizeForRisk', () => {
  const inputs = { initial: 1_000_000, years: 30, fee: 0.0008 };
  const p50 = optimizeForRisk(inputs, 0);
  const p5 = optimizeForRisk(inputs, 1);
  const r50 = evaluatePlan(p50, inputs);
  const r5 = evaluatePlan(p5, inputs);

  it('trades median income for bad-market income as risk rises', () => {
    expect(r50.overall.p50).toBeGreaterThan(r5.overall.p50);
    expect(r5.overall.p5).toBeGreaterThan(r50.overall.p5);
  });

  it('beats the Vanguard path on its own objective', () => {
    const v = evaluatePlan(vanguardStrategy(inputs), inputs);
    expect(r5.overall.p5).toBeGreaterThanOrEqual(v.overall.p5);
    expect(r50.overall.p50).toBeGreaterThanOrEqual(v.overall.p50);
  });

  it('returns a valid straight-line glide path', () => {
    for (const s of [p50, p5]) {
      expect(s.glide).toHaveLength(30);
      for (const e of s.glide) {
        expect(e).toBeGreaterThanOrEqual(0);
        expect(e).toBeLessThanOrEqual(1);
      }
    }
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
    expect(bins.map((b) => b.count)).toEqual([2, 1, 0, 1, 0]); // 9000 is above the cutoff and left out
  });
});
