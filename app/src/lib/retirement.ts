import { MARKET_HISTORY, type MarketYear } from './marketHistory';

/**
 * Retirement drawdown model.
 *
 * Portfolio: follows the glide path of the Vanguard Target Retirement fund for someone of the
 * retiree's age, which is 65 at the fund's target date. The fund holds 90% stocks until age 40,
 * reduces them steadily to 50% at 65 and to 30% at 72, and then holds 30% (the Target
 * Retirement Income allocation) for the rest of retirement. Stocks are modeled with the S&P 500; the
 * fixed-income sleeve with 10-year Treasuries plus a T-bill share standing in for the funds'
 * short-term TIPS. Rebalanced once a year. Everything is computed in real (today's) dollars.
 *
 * Withdrawals (amortization-based): at the start of each year, withdraw the level real
 * payment that would spend the current balance to exactly zero over the remaining years if
 * the portfolio earned `planningRate` (real). Good years raise the next payment, bad years
 * cut it, and the money lasts exactly the chosen number of years by construction. The
 * planning rate is the portfolio's own historical average (geometric) real return after fees.
 */

export interface Strategy {
  glide: number[]; // equity share (0–1) for each retirement year
  bondShare: number; // share of the fixed-income sleeve in 10-yr Treasuries (rest in T-bills)
  planningRate: number; // real, e.g. 0.03
}

export interface PlanInputs {
  initial: number;
  years: number;
  /** Age at the start of the plan; sets where on the Vanguard glide path it starts. */
  age: number;
  fee: number; // annual expense ratio, e.g. 0.0008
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
  firstYearMonthly: number;
  cohorts: Cohort[];
  byYear: { p10: number; p25: number; p50: number; p75: number; p90: number }[];
  overall: { p5: number; p10: number; p25: number; p50: number; p75: number; p90: number; p95: number; min: number; max: number; mean: number };
  histogram: { from: number; to: number; count: number }[];
  /** Highest constant real monthly withdrawal that never ran out in any historical sequence, same glide path. */
  fixedSafeMonthly: number;
}

/** Vanguard Target Retirement glide path: stock share at each turning point, by age. */
export const VANGUARD = {
  equityEarly: 0.9,
  declineAge: 40,
  equityAtRetirement: 0.5,
  retirementAge: 65,
  equityFinal: 0.3,
  finalAge: 72,
  /** Short-term TIPS make up roughly a quarter of the Income fund's bonds; modeled as T-bills. */
  bondShare: 0.75,
  expenseRatio: 0.0008,
};

/** Vanguard Target Retirement stock share at a given age (65 = the fund's target date). */
export function vanguardEquityAtAge(age: number): number {
  const v = VANGUARD;
  const lerp = (a0: number, e0: number, a1: number, e1: number) => e0 + ((e1 - e0) * (age - a0)) / (a1 - a0);
  if (age <= v.declineAge) return v.equityEarly;
  if (age <= v.retirementAge) return lerp(v.declineAge, v.equityEarly, v.retirementAge, v.equityAtRetirement);
  if (age <= v.finalAge) return lerp(v.retirementAge, v.equityAtRetirement, v.finalAge, v.equityFinal);
  return v.equityFinal;
}

/** Equity share for each plan year, starting at `age`. */
export function vanguardGlide(years: number, age: number = VANGUARD.retirementAge): number[] {
  return Array.from({ length: years }, (_, t) => vanguardEquityAtAge(age + t));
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

/** Fraction of the balance to withdraw at the start of a year with `n` years left (annuity due). */
export function withdrawalFraction(rate: number, n: number): number {
  if (n <= 1) return 1;
  if (Math.abs(rate) < 1e-9) return 1 / n;
  return rate / ((1 + rate) * (1 - Math.pow(1 + rate, -n)));
}

/** Per-year real portfolio returns for each start year (wrapping around the data). */
function portfolioReturns(s: Omit<Strategy, 'planningRate'>, years: number, fee: number, data: RealSeries): Float64Array[] {
  const glide = s.glide;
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
function simulate(returns: Float64Array[], years: number, planningRate: number): Float64Array[] {
  const fractions = new Float64Array(years);
  for (let t = 0; t < years; t++) fractions[t] = withdrawalFraction(planningRate, years - t);
  return returns.map((r) => {
    const w = new Float64Array(years);
    let b = 1;
    for (let t = 0; t < years; t++) {
      const draw = Math.min(b * fractions[t], b);
      w[t] = draw;
      b = (b - draw) * (1 + r[t]);
    }
    return w;
  });
}

/** Geometric-mean real return of a portfolio across every historical year, after fees. */
export function averageRealReturn(alloc: Omit<Strategy, 'planningRate'>, fee: number, data: RealSeries = realSeries()): number {
  const returns = portfolioReturns(alloc, alloc.glide.length, fee, data);
  let acc = 0;
  let count = 0;
  for (const r of returns) for (const v of r) {
    acc += Math.log(Math.max(1 + v, 1e-9));
    count++;
  }
  return Math.exp(acc / count) - 1;
}

/** Adds the planning rate: the allocation's own historical average real return after fees. */
export function withPlanningRate(alloc: Omit<Strategy, 'planningRate'>, inputs: PlanInputs, data: RealSeries = realSeries()): Strategy {
  return { ...alloc, planningRate: averageRealReturn(alloc, inputs.fee, data) };
}

/** The Vanguard Target Retirement glide path for this many years, with its planning rate. */
export function vanguardStrategy(inputs: PlanInputs, data: RealSeries = realSeries()): Strategy {
  return withPlanningRate({ glide: vanguardGlide(inputs.years, inputs.age), bondShare: VANGUARD.bondShare }, inputs, data);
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

export function evaluatePlan(s: Strategy, inputs: PlanInputs, data: RealSeries = realSeries()): PlanResult {
  const { years, initial } = inputs;
  const returns = portfolioReturns(s, years, inputs.fee, data);
  const w = simulate(returns, years, s.planningRate);
  const glide = s.glide;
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
    firstYearMonthly: toMonthly(withdrawalFraction(s.planningRate, years)),
    cohorts,
    byYear,
    overall,
    histogram: buildHistogram(all, overall.p95 > 0 ? quantile(all, 0.99) : overall.max),
    fixedSafeMonthly: toMonthly(maxFixedWithdrawal(returns, years)),
  };
}

/** Monthly withdrawal histogram bucket width, in dollars. */
export const HISTOGRAM_BIN_WIDTH = 1000;

/** $1k-wide bins from the minimum's bucket up to `top`; values above fall in the last bin. */
export function buildHistogram(sorted: number[], top: number, width = HISTOGRAM_BIN_WIDTH): { from: number; to: number; count: number }[] {
  if (!sorted.length) return [];
  const start = Math.floor(sorted[0] / width) * width;
  const count = Math.max(1, Math.ceil((top - start) / width));
  const bins = Array.from({ length: count }, (_, i) => ({ from: start + i * width, to: start + (i + 1) * width, count: 0 }));
  for (const v of sorted) bins[Math.min(count - 1, Math.max(0, Math.floor((v - start) / width)))].count++;
  return bins;
}

export interface Comparison {
  id: string;
  label: string;
  strategy: Strategy;
  result: PlanResult;
}

/** Common fixed allocations, each with its own planning rate, for comparison with the target-date plan. */
export function benchmarkStrategies(inputs: PlanInputs, data: RealSeries = realSeries()): Comparison[] {
  const constant = (equity: number) => Array.from({ length: inputs.years }, () => equity);
  const defs: { id: string; label: string; alloc: Omit<Strategy, 'planningRate'> }[] = [
    { id: '60-40', label: 'Constant 60% stocks / 40% bonds', alloc: { glide: constant(0.6), bondShare: 1 } },
    { id: '40-60', label: 'Constant 40% stocks / 60% bonds', alloc: { glide: constant(0.4), bondShare: 1 } },
    { id: 'all-stocks', label: '100% stocks', alloc: { glide: constant(1), bondShare: 1 } },
  ];
  return defs.map((d) => {
    const strategy = withPlanningRate(d.alloc, inputs, data);
    return { id: d.id, label: d.label, strategy, result: evaluatePlan(strategy, inputs, data) };
  });
}
