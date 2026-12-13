import { MARKET_HISTORY, type MarketYear } from './marketHistory';

/**
 * Retirement drawdown model.
 *
 * Portfolio: equities (S&P 500) plus a lower-risk sleeve made of 10-year Treasuries and
 * T-bills, rebalanced once a year. Everything is computed in real (today's) dollars.
 *
 * Glide path: equity share falls from `equityStart` in year 1 to `equityEnd` in the final
 * year along e(x) = end + (start − end)·(1 − x^curve), x = 0…1. curve < 1 de-risks early,
 * curve > 1 holds equities longer and de-risks late.
 *
 * Withdrawals (amortization-based): at the start of each year, withdraw the level real
 * payment that would spend the current balance to exactly zero over the remaining years if
 * the portfolio earned `planningRate` (real). Good years raise the next payment, bad years
 * cut it, and the money lasts exactly the chosen number of years by construction. An optional
 * limit on year-over-year changes smooths income; the final year always takes what is left.
 *
 * Optimizer: picks the glide path and planning rate that maximize the certainty-equivalent
 * monthly withdrawal across every historical start year, under constant relative risk
 * aversion. Higher risk aversion penalizes low-withdrawal years more heavily, which pushes
 * toward safer allocations and steadier income. The glide path is constrained to hold or
 * reduce equities over time, never increase them.
 */

export interface Strategy {
  equityStart: number; // 0–1
  equityEnd: number; // 0–1, ≤ equityStart
  curve: number; // > 0
  planningRate: number; // real, e.g. 0.03
  bondShare: number; // share of the lower-risk sleeve in 10-yr Treasuries (rest in T-bills)
}

export interface PlanInputs {
  initial: number;
  years: number;
  riskAversion: number; // CRRA gamma; 1 = log utility
  fee: number; // annual expense ratio, e.g. 0.001
  /** Max year-over-year change in the real withdrawal (e.g. 0.1 = ±10%); 0 = no limit. */
  maxChange: number;
}

export interface Cohort {
  startYear: number;
  wrapped: boolean; // sequence ran past the last data year and continued from the first
  monthly: number[]; // real monthly withdrawal for each retirement year
  equity: number[];
}

export interface PlanResult {
  strategy: Strategy;
  glide: number[]; // equity share per retirement year
  certaintyEquivalent: number; // monthly, real
  firstYearMonthly: number;
  cohorts: Cohort[];
  byYear: { p10: number; p25: number; p50: number; p75: number; p90: number }[];
  overall: { p5: number; p10: number; p25: number; p50: number; p75: number; p90: number; p95: number; min: number; max: number; mean: number };
  histogram: { from: number; to: number; count: number }[];
  /** Highest constant real monthly withdrawal that never ran out in any historical sequence, same glide path. */
  fixedSafeMonthly: number;
}

interface RealSeries {
  stocks: Float64Array;
  bonds: Float64Array;
  bills: Float64Array;
  years: number[];
}

export function realSeries(history: MarketYear[] = MARKET_HISTORY): RealSeries {
  const n = history.length;
  const stocks = new Float64Array(n);
  const bonds = new Float64Array(n);
  const bills = new Float64Array(n);
  history.forEach((h, i) => {
    stocks[i] = (1 + h.stocks) / (1 + h.inflation) - 1;
    bonds[i] = (1 + h.bonds) / (1 + h.inflation) - 1;
    bills[i] = (1 + h.bills) / (1 + h.inflation) - 1;
  });
  return { stocks, bonds, bills, years: history.map((h) => h.year) };
}

export function glidePath(s: Strategy, years: number): number[] {
  const out: number[] = [];
  for (let t = 0; t < years; t++) {
    const x = years > 1 ? t / (years - 1) : 0;
    out.push(s.equityEnd + (s.equityStart - s.equityEnd) * (1 - Math.pow(x, s.curve)));
  }
  return out;
}

/** Fraction of the balance to withdraw at the start of a year with `n` years left (annuity due). */
export function withdrawalFraction(rate: number, n: number): number {
  if (n <= 1) return 1;
  if (Math.abs(rate) < 1e-9) return 1 / n;
  return rate / ((1 + rate) * (1 - Math.pow(1 + rate, -n)));
}

/** Per-year real portfolio returns for each start year (wrapping around the data). */
function portfolioReturns(s: Strategy, years: number, fee: number, data: RealSeries): Float64Array[] {
  const glide = glidePath(s, years);
  const n = data.stocks.length;
  const out: Float64Array[] = [];
  for (let start = 0; start < n; start++) {
    const r = new Float64Array(years);
    for (let t = 0; t < years; t++) {
      const i = (start + t) % n;
      const safe = s.bondShare * data.bonds[i] + (1 - s.bondShare) * data.bills[i];
      r[t] = glide[t] * data.stocks[i] + (1 - glide[t]) * safe - fee;
    }
    out.push(r);
  }
  return out;
}

/** Simulates amortization-based withdrawals; returns annual withdrawals as a fraction of the initial balance. */
function simulate(returns: Float64Array[], years: number, planningRate: number, maxChange: number): Float64Array[] {
  const fractions = new Float64Array(years);
  for (let t = 0; t < years; t++) fractions[t] = withdrawalFraction(planningRate, years - t);
  return returns.map((r) => {
    const w = new Float64Array(years);
    let b = 1;
    for (let t = 0; t < years; t++) {
      let draw = b * fractions[t];
      if (maxChange > 0 && t > 0 && t < years - 1) {
        draw = clamp(draw, w[t - 1] * (1 - maxChange), w[t - 1] * (1 + maxChange));
      }
      draw = Math.min(draw, b);
      w[t] = draw;
      b = (b - draw) * (1 + r[t]);
    }
    return w;
  });
}

/** CRRA certainty equivalent of a set of positive amounts. */
export function certaintyEquivalent(values: ArrayLike<number>, gamma: number): number {
  let acc = 0;
  let count = 0;
  for (let i = 0; i < values.length; i++) {
    const v = Math.max(values[i], 1e-12);
    acc += Math.abs(gamma - 1) < 1e-9 ? Math.log(v) : Math.pow(v, 1 - gamma);
    count++;
  }
  const mean = acc / count;
  return Math.abs(gamma - 1) < 1e-9 ? Math.exp(mean) : Math.pow(mean, 1 / (1 - gamma));
}

function score(s: Strategy, inputs: PlanInputs, data: RealSeries): number {
  const w = simulate(portfolioReturns(s, inputs.years, inputs.fee, data), inputs.years, s.planningRate, inputs.maxChange);
  const all = new Float64Array(w.length * inputs.years);
  w.forEach((row, i) => all.set(row, i * inputs.years));
  return certaintyEquivalent(all, inputs.riskAversion);
}

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

function normalize(s: Strategy): Strategy {
  const equityStart = clamp(s.equityStart, 0, 1);
  return {
    equityStart,
    equityEnd: clamp(s.equityEnd, 0, equityStart),
    curve: clamp(s.curve, 0.2, 5),
    planningRate: clamp(s.planningRate, -0.01, 0.08),
    bondShare: clamp(s.bondShare, 0, 1),
  };
}

export function optimizeStrategy(inputs: PlanInputs, data: RealSeries = realSeries()): Strategy {
  // Coarse grid search.
  let best: Strategy | null = null;
  let bestScore = -Infinity;
  const tryS = (cand: Strategy) => {
    const s = normalize(cand);
    const v = score(s, inputs, data);
    if (v > bestScore) {
      bestScore = v;
      best = s;
    }
  };
  for (let es = 0; es <= 10; es++) {
    for (let ee = 0; ee <= es; ee += 2) {
      for (const curve of es === ee ? [1] : [0.5, 1, 2]) {
        for (const bondShare of [0.5, 1]) {
          for (let r = 0; r <= 6; r++) {
            tryS({ equityStart: es / 10, equityEnd: ee / 10, curve, planningRate: r / 100, bondShare });
          }
        }
      }
    }
  }

  // Coordinate refinement with shrinking steps.
  let cur = best!;
  const steps = { equityStart: 0.05, equityEnd: 0.05, curve: 0.3, planningRate: 0.005, bondShare: 0.125 };
  const keys = Object.keys(steps) as (keyof Strategy)[];
  for (let iter = 0; iter < 60; iter++) {
    let improved = false;
    for (const k of keys) {
      for (const dir of [1, -1]) {
        const cand = normalize({ ...cur, [k]: k === 'curve' ? cur.curve * Math.exp(dir * steps.curve) : cur[k] + dir * steps[k] });
        const v = score(cand, inputs, data);
        if (v > bestScore + 1e-12) {
          bestScore = v;
          cur = cand;
          improved = true;
        }
      }
    }
    if (!improved) {
      for (const k of keys) steps[k] /= 2;
      if (steps.equityStart < 0.004) break;
    }
  }
  return cur;
}

export function quantile(sorted: ArrayLike<number>, q: number): number {
  if (!sorted.length) return 0;
  const pos = (sorted.length - 1) * q;
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (pos - lo);
}

function maxFixedWithdrawal(returns: Float64Array[], years: number): number {
  // Constant annual draw (fraction of initial) that survives every sequence; binary search.
  const survives = (w: number) =>
    returns.every((r) => {
      let b = 1;
      for (let t = 0; t < years; t++) {
        b -= w;
        if (b < -1e-9) return false;
        b *= 1 + r[t];
      }
      return true;
    });
  let lo = 0;
  let hi = 1;
  for (let i = 0; i < 50; i++) {
    const mid = (lo + hi) / 2;
    if (survives(mid)) lo = mid;
    else hi = mid;
  }
  return lo;
}

export function evaluatePlan(strategy: Strategy, inputs: PlanInputs, data: RealSeries = realSeries()): PlanResult {
  const s = normalize(strategy);
  const { years, initial } = inputs;
  const returns = portfolioReturns(s, years, inputs.fee, data);
  const w = simulate(returns, years, s.planningRate, inputs.maxChange);
  const glide = glidePath(s, years);
  const toMonthly = (frac: number) => (frac * initial) / 12;

  const n = data.years.length;
  const cohorts: Cohort[] = w.map((row, start) => ({
    startYear: data.years[start],
    wrapped: start + years > n,
    monthly: Array.from(row, toMonthly),
    equity: glide,
  }));

  const byYear = glide.map((_, t) => {
    const col = cohorts.map((c) => c.monthly[t]).sort((a, b) => a - b);
    return { p10: quantile(col, 0.1), p25: quantile(col, 0.25), p50: quantile(col, 0.5), p75: quantile(col, 0.75), p90: quantile(col, 0.9) };
  });

  const all = cohorts.flatMap((c) => c.monthly).sort((a, b) => a - b);
  const mean = all.reduce((a, v) => a + v, 0) / all.length;
  const overall = {
    p5: quantile(all, 0.05),
    p10: quantile(all, 0.1),
    p25: quantile(all, 0.25),
    p50: quantile(all, 0.5),
    p75: quantile(all, 0.75),
    p90: quantile(all, 0.9),
    p95: quantile(all, 0.95),
    min: all[0],
    max: all[all.length - 1],
    mean,
  };

  return {
    strategy: s,
    glide,
    certaintyEquivalent: certaintyEquivalent(all, inputs.riskAversion),
    firstYearMonthly: toMonthly(withdrawalFraction(s.planningRate, years)),
    cohorts,
    byYear,
    overall,
    histogram: buildHistogram(all, overall.p95 > 0 ? quantile(all, 0.99) : overall.max),
    fixedSafeMonthly: toMonthly(maxFixedWithdrawal(returns, years)),
  };
}

/** Bins on "nice" boundaries from 0 (or near the minimum) up to `top`; values above fall in the last bin. */
function buildHistogram(sorted: number[], top: number): { from: number; to: number; count: number }[] {
  if (!sorted.length) return [];
  const min = sorted[0];
  const span = Math.max(top - min, 1);
  const rough = span / 24;
  const mag = Math.pow(10, Math.floor(Math.log10(rough)));
  const width = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((x) => x >= rough)!;
  const start = Math.floor(min / width) * width;
  const count = Math.max(1, Math.ceil((top - start) / width));
  const bins = Array.from({ length: count }, (_, i) => ({ from: start + i * width, to: start + (i + 1) * width, count: 0 }));
  for (const v of sorted) bins[Math.min(count - 1, Math.max(0, Math.floor((v - start) / width)))].count++;
  return bins;
}

export const RISK_LEVELS = [
  { id: 'low', label: 'Low: steadiest income', gamma: 8 },
  { id: 'moderate', label: 'Moderate', gamma: 4 },
  { id: 'high', label: 'High: more upside, bigger swings', gamma: 2 },
] as const;

export interface Comparison {
  id: string;
  label: string;
  strategy: Strategy;
  result: PlanResult;
}

/** Best planning rate (0–6% real, 0.25% steps) for an otherwise fixed allocation. */
export function bestPlanningRate(alloc: Omit<Strategy, 'planningRate'>, inputs: PlanInputs, data: RealSeries = realSeries()): Strategy {
  let best = { ...alloc, planningRate: 0 };
  let bestScore = -Infinity;
  for (let i = 0; i <= 24; i++) {
    const s = { ...alloc, planningRate: i / 400 };
    const v = score(s, inputs, data);
    if (v > bestScore) {
      bestScore = v;
      best = s;
    }
  }
  return best;
}

/** Common rules of thumb, each with its own best planning rate, for comparison with the optimized plan. */
export function benchmarkStrategies(inputs: PlanInputs, data: RealSeries = realSeries()): Comparison[] {
  const defs: { id: string; label: string; alloc: Omit<Strategy, 'planningRate'> }[] = [
    { id: 'target-date', label: 'Target-date style: 90% → 30% stocks', alloc: { equityStart: 0.9, equityEnd: 0.3, curve: 1, bondShare: 1 } },
    { id: '60-40', label: 'Constant 60% stocks / 40% bonds', alloc: { equityStart: 0.6, equityEnd: 0.6, curve: 1, bondShare: 1 } },
    { id: '40-60', label: 'Constant 40% stocks / 60% bonds', alloc: { equityStart: 0.4, equityEnd: 0.4, curve: 1, bondShare: 1 } },
    { id: 'all-stocks', label: '100% stocks', alloc: { equityStart: 1, equityEnd: 1, curve: 1, bondShare: 1 } },
  ];
  return defs.map((d) => {
    const strategy = bestPlanningRate(d.alloc, inputs, data);
    return { id: d.id, label: d.label, strategy, result: evaluatePlan(strategy, inputs, data) };
  });
}
