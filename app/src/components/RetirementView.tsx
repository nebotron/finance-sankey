import { Component, useEffect, useMemo, useState, type ReactNode } from 'react';
import { benchmarkStrategies, evaluatePlan, VANGUARD, vanguardEquityAtAge, vanguardStrategy, withdrawalFraction, type PlanInputs, type PlanResult, type Strategy } from '../lib/retirement';
import { MARKET_HISTORY } from '../lib/marketHistory';
import { fmtMoney, fmtPct } from '../lib/format';
import { FanChart, GlideChart, Histogram } from './RetirementCharts';

interface Settings {
  initial: number;
  years: number;
  age: number;
  feePct: number;
}

const STORE_KEY = 'finance-sankey/retirement-v1';
const DEFAULTS: Settings = { initial: 1_000_000, years: 30, age: 65, feePct: VANGUARD.expenseRatio * 100 };
const FIRST_YEAR = MARKET_HISTORY[0].year;
const LAST_YEAR = MARKET_HISTORY[MARKET_HISTORY.length - 1].year;

function loadSettings(): Settings {
  try {
    const raw = JSON.parse(localStorage.getItem(STORE_KEY) ?? 'null');
    if (!raw) return DEFAULTS;
    const pick = (k: keyof Settings) => (typeof raw[k] === 'number' && Number.isFinite(raw[k]) ? raw[k] : DEFAULTS[k]);
    return { initial: pick('initial'), years: pick('years'), age: pick('age'), feePct: pick('feePct') };
  } catch {
    return DEFAULTS;
  }
}

function toInputs(s: Settings): PlanInputs {
  return {
    initial: s.initial > 0 ? s.initial : DEFAULTS.initial,
    years: Math.min(60, Math.max(2, Math.round(s.years))),
    age: clampAge(s.age),
    fee: Math.max(0, s.feePct) / 100,
  };
}

const clampAge = (a: number) => Math.min(100, Math.max(18, Math.round(a)));

/** The plan year (1-based) in which the plan reaches `age`. */
const yearAt = (start: number, age: number) => age - start + 1;

function describeGlide(years: number, age: number): string {
  const v = VANGUARD;
  const endAge = age + years - 1;
  const parts: string[] = [`Hold ${fmtPct(vanguardEquityAtAge(age))} stocks at age ${age} (year 1)`];
  if (age < v.declineAge && endAge > v.declineAge) parts.push(`until age ${v.declineAge}`);
  if (age < v.retirementAge && endAge >= v.retirementAge) parts.push(`then reduce them steadily to ${fmtPct(v.equityAtRetirement)} at ${v.retirementAge} (year ${yearAt(age, v.retirementAge)})`);
  if (age < v.finalAge && endAge >= v.finalAge) parts.push(`${fmtPct(v.equityFinal)} at ${v.finalAge} (year ${yearAt(age, v.finalAge)})`);
  if (endAge > Math.max(age, v.finalAge)) parts.push(`then hold ${fmtPct(v.equityFinal)}`);
  else if (age < v.finalAge) parts.push(`ending at ${fmtPct(vanguardEquityAtAge(endAge))} at age ${endAge}`);
  return `${parts.join(', ')}. This is the Vanguard Target Retirement fund for someone your age (its target date is the year you turn ${v.retirementAge}).`;
}

function safeSleeve(s: Strategy): string {
  return `${fmtPct(s.bondShare)} 10-year Treasuries, ${fmtPct(1 - s.bondShare)} T-bills (standing in for the funds' short-term TIPS)`;
}

function RetirementPlanner({ expenses }: { expenses: { monthly: number; months: number } | null }) {
  const [settings, setSettings] = useState<Settings>(loadSettings);
  const [draft, setDraft] = useState({ initial: String(settings.initial), years: String(settings.years), age: String(settings.age), feePct: String(settings.feePct) });
  const inputs = useMemo(() => toInputs(settings), [settings]);

  useEffect(() => {
    localStorage.setItem(STORE_KEY, JSON.stringify(settings));
  }, [settings]);

  const [cohortYear, setCohortYear] = useState<number | ''>('');
  const result = useMemo(() => evaluatePlan(vanguardStrategy(inputs), inputs), [inputs]);
  const benchmarks = useMemo(() => benchmarkStrategies(inputs), [inputs]);

  const commitNumber = (key: 'initial' | 'years' | 'age' | 'feePct', raw: string) => {
    const v = Number(raw.replace(/[$,\s%]/g, ''));
    if (!Number.isFinite(v) || v < 0 || (key === 'initial' && v <= 0)) {
      setDraft((d) => ({ ...d, [key]: String(settings[key]) }));
      return;
    }
    const clean = key === 'years' ? Math.min(60, Math.max(2, Math.round(v))) : key === 'age' ? clampAge(v) : v;
    setDraft((d) => ({ ...d, [key]: String(clean) }));
    setSettings((s) => ({ ...s, [key]: clean }));
  };

  const cohort = cohortYear !== '' ? result.cohorts.find((c) => c.startYear === cohortYear) : undefined;
  const sortedCohorts = useMemo(
    () => [...result.cohorts].map((c) => ({ ...c, low: Math.min(...c.monthly) })).sort((a, b) => a.low - b.low),
    [result],
  );
  const fullWindows = result.cohorts.filter((c) => !c.wrapped).length;

  return (
    <div className="retirement">
      <section className="card">
        <div className="card-head">
          <h2>Retirement drawdown plan</h2>
        </div>
        <p className="muted small" style={{ margin: '0 0 12px' }}>
          Enter what you have, your age and how long the money must last. The plan invests the way the Vanguard Target Retirement fund for
          your age does, withdraws a share of the balance each year, and shows the range of monthly income you'd have received in every historical
          market since {FIRST_YEAR}, in today's dollars.
        </p>
        <div className="filters" role="group" aria-label="Plan inputs">
          <label className="field">
            <span>Starting portfolio ($)</span>
            <input
              inputMode="decimal"
              value={draft.initial}
              onChange={(e) => setDraft({ ...draft, initial: e.target.value })}
              onBlur={(e) => commitNumber('initial', e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && commitNumber('initial', e.currentTarget.value)}
              style={{ width: 150 }}
            />
          </label>
          <label className="field">
            <span>Your age now</span>
            <input
              type="number"
              min={18}
              max={100}
              value={draft.age}
              onChange={(e) => setDraft({ ...draft, age: e.target.value })}
              onBlur={(e) => commitNumber('age', e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && commitNumber('age', e.currentTarget.value)}
              style={{ width: 80 }}
            />
          </label>
          <label className="field">
            <span>Years it must last</span>
            <input
              type="number"
              min={2}
              max={60}
              value={draft.years}
              onChange={(e) => setDraft({ ...draft, years: e.target.value })}
              onBlur={(e) => commitNumber('years', e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && commitNumber('years', e.currentTarget.value)}
              style={{ width: 90 }}
            />
          </label>
          <label className="field">
            <span>Annual fees (%)</span>
            <input
              type="number"
              step={0.05}
              min={0}
              value={draft.feePct}
              onChange={(e) => setDraft({ ...draft, feePct: e.target.value })}
              onBlur={(e) => commitNumber('feePct', e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && commitNumber('feePct', e.currentTarget.value)}
              style={{ width: 90 }}
            />
          </label>
        </div>
      </section>

      <div className="stats">
            <div className="stat">
              <div className="stat-label">Year-1 monthly withdrawal</div>
              <div className="stat-value">{fmtMoney(result.firstYearMonthly)}</div>
              <div className="stat-sub">{fmtPct((result.firstYearMonthly * 12) / inputs.initial)} of the portfolio this year</div>
            </div>
            <div className="stat">
              <div className="stat-label">Typical month (median)</div>
              <div className="stat-value">{fmtMoney(result.overall.p50)}</div>
              <div className="stat-sub">
                Middle half: {fmtMoney(result.overall.p25)} – {fmtMoney(result.overall.p75)}
              </div>
            </div>
            <div className="stat">
              <div className="stat-label">Bad case (10th percentile)</div>
              <div className="stat-value">{fmtMoney(result.overall.p10)}</div>
              <div className="stat-sub">9 in 10 months paid more than this</div>
            </div>
            <div className="stat">
              <div className="stat-label">Worst month in history</div>
              <div className="stat-value">{fmtMoney(result.overall.min)}</div>
              <div className="stat-sub">Lowest of {(result.cohorts.length * inputs.years * 12).toLocaleString()} simulated months</div>
            </div>
          </div>

          <section className="card">
            <div className="card-head">
              <h2>Investment glide path: Vanguard Target Retirement</h2>
            </div>
            <p className="plan-summary">
              {describeGlide(inputs.years, inputs.age)} Keep the rest in {safeSleeve(result.strategy)}, and rebalance once a year.
            </p>
            <GlideChart glide={result.glide} bondShare={result.strategy.bondShare} />
          </section>

          <section className="card">
            <div className="card-head">
              <h2>How much to withdraw each year</h2>
            </div>
            <p className="plan-summary">
              At the start of each year, withdraw the amount that would spend your current balance to zero over the years left, assuming a{' '}
              {(result.strategy.planningRate * 100).toFixed(1)}% real return (this portfolio's historical average after fees). Strong
              markets raise next year's income; weak ones lower it, so the money never runs out early.
            </p>
            <WithdrawalTable result={result} years={inputs.years} />
            <p className="hint">
              For comparison: a fixed withdrawal that never adjusts could have been at most {fmtMoney(result.fixedSafeMonthly)}/month with this
              allocation to survive every historical start year ({fmtPct((result.fixedSafeMonthly * 12) / inputs.initial)} of the starting
              balance, like the "4% rule").
            </p>
          </section>

          <section className="card">
            <div className="card-head">
              <h2>Monthly income over time, in today's dollars</h2>
              <label className="field">
                <span>Show a historical retirement starting in</span>
                <select value={cohortYear} onChange={(e) => setCohortYear(e.target.value ? Number(e.target.value) : '')}>
                  <option value="">None</option>
                  {result.cohorts.map((c) => (
                    <option key={c.startYear} value={c.startYear}>
                      {c.startYear}
                      {c.wrapped ? ' (wraps)' : ''}
                    </option>
                  ))}
                </select>
              </label>
            </div>
            <FanChart bands={result.byYear} highlight={cohort?.monthly} highlightLabel={cohort ? `Retired in ${cohort.startYear}` : undefined} />
            <p className="hint">
              Each band shows the spread across {result.cohorts.length} retirements, one starting in each year from {FIRST_YEAR} to {LAST_YEAR}.
            </p>
          </section>

          <section className="card">
            <div className="card-head">
              <h2>Distribution of monthly withdrawals</h2>
            </div>
            <Histogram
              bins={result.histogram}
              total={result.cohorts.length * inputs.years}
              markers={[
                { label: '5th pct', value: result.overall.p5 },
                { label: 'Median', value: result.overall.p50 },
                ...(expenses && expenses.monthly > 0 ? [{ label: 'Current expenses', value: expenses.monthly, accent: true }] : []),
              ]}
            />
            <p className="hint">
              Every month of every simulated retirement, in today's dollars. Withdrawals are set once a year, so each year contributes 12 equal
              months.{' '}
              {expenses && expenses.monthly > 0
                ? `Current expenses is the monthly average of your “Expenses” category over the last ${expenses.months === 1 ? 'month' : `${expenses.months} months`} of imported transactions.`
                : 'Import transactions to compare against your current monthly expenses.'}
            </p>
          </section>

          <ComparisonTable current={result} benchmarks={benchmarks} />

          <details className="card">
            <summary>
              <strong>Every historical start year</strong> <span className="muted small">(toughest first)</span>
            </summary>
            <div className="table-scroll">
              <table className="table">
                <thead>
                  <tr>
                    <th>Retired in</th>
                    <th className="num">Year 1</th>
                    <th className="num">Lowest month</th>
                    <th className="num">Median month</th>
                    <th className="num">Final year</th>
                  </tr>
                </thead>
                <tbody>
                  {sortedCohorts.map((c) => {
                    const sorted = [...c.monthly].sort((a, b) => a - b);
                    return (
                      <tr key={c.startYear} className="clickable" onClick={() => setCohortYear(c.startYear)}>
                        <td>
                          {c.startYear}
                          {c.wrapped && <span className="muted small"> wraps</span>}
                        </td>
                        <td className="num">{fmtMoney(c.monthly[0])}</td>
                        <td className="num">{fmtMoney(c.low)}</td>
                        <td className="num">{fmtMoney(sorted[Math.floor(sorted.length / 2)])}</td>
                        <td className="num">{fmtMoney(c.monthly[c.monthly.length - 1])}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </details>

          <section className="card method">
            <h2>Method and caveats</h2>
            <ul>
              <li>
                Annual US returns {FIRST_YEAR}–{LAST_YEAR} (S&P 500 with dividends, 10-year Treasuries, 3-month T-bills), adjusted for CPI
                inflation. Source: A. Damodaran, NYU Stern. Fees are subtracted every year.
              </li>
              <li>
                One simulated retirement starts in each year. {fullWindows} of {result.cohorts.length} fit inside the data; the rest continue from
                {` ${FIRST_YEAR}`} after reaching {LAST_YEAR} ("wraps") so recent years count as often as early ones.
              </li>
              <li>
                The glide path follows Vanguard's published Target Retirement path by age: 90% stocks until 40, falling steadily to 50% at 65
                (the target date) and 30% at 72, then constant. Vanguard's funds hold US and international stocks and bonds plus short-term TIPS; here they are
                approximated with the S&P 500, 10-year Treasuries and T-bills.
              </li>
              <li>
                History is one path. Future returns, especially for bonds starting from different yields, may be better or worse than any period
                shown. Taxes, Social Security, pensions and other income are not modeled; this is not financial advice.
              </li>
            </ul>
          </section>
    </div>
  );
}

function WithdrawalTable({ result, years }: { result: PlanResult; years: number }) {
  const marks = [1, 5, 10, 15, 20, 25, 30, 40, 50, 60].filter((y) => y < years);
  if (marks[marks.length - 1] !== years) marks.push(years);
  return (
    <div className="table-scroll">
      <table className="table">
        <thead>
          <tr>
            <th>Year</th>
            <th className="num">Stocks</th>
            <th className="num">Rate if the balance were unchanged</th>
            <th className="num">Monthly: bad (10th pct)</th>
            <th className="num">Median</th>
            <th className="num">Good (90th pct)</th>
          </tr>
        </thead>
        <tbody>
          {marks.map((y) => {
            const b = result.byYear[y - 1];
            const remaining = years - y + 1;
            const frac = withdrawalFraction(result.strategy.planningRate, remaining);
            return (
              <tr key={y}>
                <td>{y}</td>
                <td className="num">{fmtPct(result.glide[y - 1])}</td>
                <td className="num">{remaining <= 1 ? 'All that remains' : `${(frac * 100).toFixed(1)}% of balance`}</td>
                <td className="num">{fmtMoney(b.p10)}</td>
                <td className="num">{fmtMoney(b.p50)}</td>
                <td className="num">{fmtMoney(b.p90)}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

function ComparisonTable({ current, benchmarks }: { current: PlanResult; benchmarks: { id: string; label: string; result: PlanResult }[] }) {
  const rows = [{ id: 'vanguard', label: 'Vanguard target-date glide path (this plan)', result: current, mark: true }, ...benchmarks.map((b) => ({ ...b, mark: false }))];
  return (
    <section className="card">
      <div className="card-head">
        <h2>Compared with common allocations</h2>
      </div>
      <div className="table-scroll">
        <table className="table">
          <thead>
            <tr>
              <th>Allocation (same withdrawal rule, each planning on its own average return)</th>
              <th className="num">Year 1</th>
              <th className="num">Median</th>
              <th className="num">10th pct</th>
              <th className="num">Worst month</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id} className={r.mark ? 'current-row' : undefined}>
                <td>{r.label}</td>
                <td className="num">{fmtMoney(r.result.firstYearMonthly)}</td>
                <td className="num">{fmtMoney(r.result.overall.p50)}</td>
                <td className="num">{fmtMoney(r.result.overall.p10)}</td>
                <td className="num">{fmtMoney(r.result.overall.min)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

/** Keeps a bug in the planner from blanking the whole app; offers a reset instead. */
class PlannerBoundary extends Component<{ children: ReactNode }, { error: Error | null }> {
  state = { error: null as Error | null };
  static getDerivedStateFromError(error: Error) {
    return { error };
  }
  componentDidCatch(error: Error) {
    console.error('Retirement planner failed', error);
  }
  render() {
    if (!this.state.error) return this.props.children;
    return (
      <div className="banner error">
        The retirement planner hit an error: {this.state.error.message}.{' '}
        <button
          className="link-btn"
          onClick={() => {
            localStorage.removeItem(STORE_KEY);
            this.setState({ error: null });
          }}
        >
          Reset the planner
        </button>
      </div>
    );
  }
}

export function RetirementView({ expenses }: { expenses?: { monthly: number; months: number } | null }) {
  return (
    <PlannerBoundary>
      <RetirementPlanner expenses={expenses ?? null} />
    </PlannerBoundary>
  );
}
