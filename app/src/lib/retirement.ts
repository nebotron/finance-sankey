import { MARKET_HISTORY, type MarketYear } from './marketHistory';

/**
 * Retirement drawdown model.
 *
 * Portfolio: follows the in-retirement glide path of Vanguard's Target Retirement funds,
 * starting at the target date. The fund holds about 50% stocks at the target date, glides
 * down to about 30% over the next seven years, and then holds 30% (the Target Retirement
 * Income allocation) for the rest of retirement. Stocks are modeled with the S&P 500; the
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

/** Vanguard Target Retirement: stock share at the target date and once the glide path levels off. */
export const VANGUARD = {
  equityAtRetirement: 0.5,
  equityFinal: 0.3,
  yearsToFinal: 7,
  /** Short-term TIPS make up roughly a quarter of the Income fund's bonds; modeled as T-bills. */
  bondShare: 0.75,
  expenseRatio: 0.0008,
};

/** Equity share for each retirement year (year 1 = the target date). */
export function vanguardGlide(years: number): number[] {
  const { equityAtRetirement: a, equityFinal: b, yearsToFinal: k } = VANGUARD;
  return Array.from({ length: years }, (_, t) => (t >= k ? b : a - ((a - b) * t) / k));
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
  return withPlanningRate({ glide: vanguardGlide(inputs.years), bondShare: VANGUARD.bondShare }, inputs, data);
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
