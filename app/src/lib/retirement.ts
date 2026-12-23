import { MARKET_HISTORY, type MarketYear } from './marketHistory';

/**
 * Retirement drawdown model.
 *
 * Portfolio: follows the glide path of a Vanguard Target Retirement fund from its target date,
 * i.e. the plan starts at retirement: 50% stocks in year 1, reduced steadily to 30% seven years
 * later, then held at 30% (the Target Retirement Income allocation) for the rest of the plan. Stocks are modeled with the S&P 500; the
 * fixed-income sleeve with 10-year Treasuries plus a T-bill share standing in for the funds'
 * short-term TIPS. Rebalanced once a year. Everything is computed in real (today's) dollars.
 *
 * Withdrawals (amortization-based): at the start of each year, withdraw the level real
 * payment that would spend the current balance to exactly zero over the remaining years if
 * the portfolio earned `planningRate` (real). Good years raise the next payment, bad years
 * cut it, and the money lasts exactly the chosen number of years by construction. The
 * planning rate is the portfolio's own historical average (geometric) real return after fees.
 *
 * Risk setting: `optimizeForRisk` searches linear glide paths (stock share at the start and at
 * the end, either can be higher), the fixed-income mix and the planning rate, and picks the
 * combination that maximizes (1 − risk)·median + risk·5th percentile of every monthly
 * withdrawal across every historical start year. risk = 0 optimizes typical income; risk = 1
 * optimizes income in bad markets.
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

/** Equity share for each plan year, starting at `age` (default: the fund's target date). */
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
  return withPlanningRate({ glide: vanguardGlide(inputs.years), bondShare: VANGUARD.bondShare }, inputs, data);
}

export function linearGlide(start: number, end: number, years: number): number[] {
  return Array.from({ length: years }, (_, t) => (years > 1 ? start + ((end - start) * t) / (years - 1) : start));
}

/** Blend of the median and 5th percentile of all monthly withdrawals that `optimizeForRisk` maximizes. */
export function riskScore(sortedMonthly: ArrayLike<number>, risk: number): number {
  return (1 - risk) * quantile(sortedMonthly, 0.5) + risk * quantile(sortedMonthly, 0.05);
}

const BOND_SHARES = [0, 0.5, 1];

/**
 * The linear glide path, fixed-income mix and planning rate that maximize
 * (1 − risk)·p50 + risk·p5 of monthly withdrawals across every historical start year.
 * Coarse grid (stocks in 20% steps, rates in 0.5% steps), then a finer search around the best
 * (10% and 0.125% steps).
 */
export function optimizeForRisk(inputs: PlanInputs, risk: number, data: RealSeries = realSeries()): Strategy {
  const r = Math.min(1, Math.max(0, risk));
  const { years } = inputs;
  const all = new Float64Array(data.stocks.length * years);
  let best: { start: number; end: number; bondShare: number; rate: number } | null = null;
  let bestScore = -Infinity;
  const seen = new Set<string>();
  const tryGlide = (start: number, end: number, bondShare: number, rates: number[]) => {
    const key = `${start}|${end}|${bondShare}`;
    const alloc = { glide: linearGlide(start, end, years), bondShare };
    const returns = portfolioReturns(alloc, years, inputs.fee, data);
    for (const rate of rates) {
      const k = `${key}|${rate}`;
      if (seen.has(k)) continue;
      seen.add(k);
      simulate(returns, years, rate).forEach((row, i) => all.set(row, i * years));
      all.sort();
      const v = riskScore(all, r);
      if (v > bestScore + 1e-12) {
        bestScore = v;
        best = { start, end, bondShare, rate };
      }
    }
  };
  const round = (v: number, step: number) => Math.round(v / step) * step;
  const coarseRates = Array.from({ length: 16 }, (_, i) => round(-0.01 + i * 0.005, 0.00125));
  for (let a = 0; a <= 5; a++) for (let b = 0; b <= 5; b++) for (const bs of BOND_SHARES) tryGlide(a / 5, b / 5, bs, coarseRates);

  const c = best!;
  const fineRates = Array.from({ length: 9 }, (_, i) => round(c.rate - 0.005 + i * 0.00125, 0.00125)).filter((v) => v >= -0.02 && v <= 0.08);
  const near = (v: number) => [v - 0.1, v, v + 0.1].map((x) => round(x, 0.1)).filter((x) => x >= -1e-9 && x <= 1 + 1e-9);
  for (const a of near(c.start)) for (const b of near(c.end)) for (const bs of BOND_SHARES) tryGlide(a, b, bs, fineRates);

  const f = best!;
  return { glide: linearGlide(f.start, f.end, years), bondShare: f.bondShare, planningRate: f.rate };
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
    histogram: buildHistogram(all, overall.p90),
    fixedSafeMonthly: toMonthly(maxFixedWithdrawal(returns, years)),
  };
}

/** Monthly withdrawal histogram bucket width, in dollars. */
export const HISTOGRAM_BIN_WIDTH = 1000;

/** $1k-wide bins from the minimum's bucket up to `top`; values above `top` are left out. */
export function buildHistogram(sorted: number[], top: number, width = HISTOGRAM_BIN_WIDTH): { from: number; to: number; count: number }[] {
  if (!sorted.length) return [];
  const start = Math.floor(sorted[0] / width) * width;
  const count = Math.max(1, Math.ceil((top - start) / width));
  const bins = Array.from({ length: count }, (_, i) => ({ from: start + i * width, to: start + (i + 1) * width, count: 0 }));
  for (const v of sorted) {
    if (v > top) break; // sorted ascending: the rest are above the cutoff too
    bins[Math.min(count - 1, Math.max(0, Math.floor((v - start) / width)))].count++;
  }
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
