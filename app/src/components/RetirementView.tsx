import { Component, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { evaluatePlan, RISK_LEVELS, withdrawalFraction, type PlanInputs, type PlanResult, type Strategy } from '../lib/retirement';
import type { WorkerRequest, WorkerResponse } from '../lib/retirement.worker';
import { MARKET_HISTORY } from '../lib/marketHistory';
import { fmtMoney, fmtPct } from '../lib/format';
import { FanChart, GlideChart, Histogram } from './RetirementCharts';

type RiskId = (typeof RISK_LEVELS)[number]['id'];

interface Settings {
  initial: number;
  years: number;
  risk: RiskId;
  maxChange: number;
  feePct: number;
}

const SMOOTHING = [
  { value: 0, label: 'None: follow the market fully' },
  { value: 0.15, label: 'Light: at most ±15% a year' },
  { value: 0.1, label: 'Moderate: at most ±10% a year' },
  { value: 0.05, label: 'Strong: at most ±5% a year' },
];

const STORE_KEY = 'finance-sankey/retirement-v1';
const DEFAULTS: Settings = { initial: 1_000_000, years: 30, risk: 'moderate', maxChange: 0.1, feePct: 0.1 };
const FIRST_YEAR = MARKET_HISTORY[0].year;
const LAST_YEAR = MARKET_HISTORY[MARKET_HISTORY.length - 1].year;

function loadSettings(): Settings {
  try {
    const raw = JSON.parse(localStorage.getItem(STORE_KEY) ?? 'null');
    return raw ? { ...DEFAULTS, ...raw } : DEFAULTS;
  } catch {
    return DEFAULTS;
  }
}

function toInputs(s: Settings): PlanInputs {
  return {
    initial: s.initial > 0 ? s.initial : DEFAULTS.initial,
    years: Math.min(60, Math.max(2, Math.round(s.years))),
    riskAversion: RISK_LEVELS.find((r) => r.id === s.risk)!.gamma,
    maxChange: s.maxChange,
    fee: Math.max(0, s.feePct) / 100,
  };
}

function describeGlide(s: Strategy, years: number): string {
  const start = fmtPct(s.equityStart);
  const end = fmtPct(s.equityEnd);
  if (s.equityStart - s.equityEnd < 0.02) return `Hold about ${start} in stocks throughout.`;
  const when = s.curve > 1.6 ? 'holding most of it until late in retirement, then de-risking' : s.curve < 0.65 ? 'cutting stocks early, then leveling off' : 'reducing steadily';
  return `Start at ${start} stocks and glide to ${end} by year ${years}, ${when}.`;
}

function safeSleeve(s: Strategy): string {
  if (s.bondShare > 0.95) return '10-year Treasuries';
  if (s.bondShare < 0.05) return 'T-bills (cash)';
  return `${fmtPct(s.bondShare)} 10-year Treasuries, ${fmtPct(1 - s.bondShare)} T-bills`;
}

function RetirementPlanner({ expenses }: { expenses: { monthly: number; months: number } | null }) {
  const [settings, setSettings] = useState<Settings>(loadSettings);
  const [draft, setDraft] = useState({ initial: String(settings.initial), years: String(settings.years), feePct: String(settings.feePct) });
  const [response, setResponse] = useState<WorkerResponse | null>(null);
  const [busy, setBusy] = useState(true);
  const [mode, setMode] = useState<'optimized' | 'custom'>('optimized');
  const [custom, setCustom] = useState<Strategy | null>(null);
  const [cohortYear, setCohortYear] = useState<number | ''>('');
  const worker = useRef<Worker | null>(null);
  const reqId = useRef(0);

  const formInputs = useMemo(() => toInputs(settings), [settings]);

  useEffect(() => {
    localStorage.setItem(STORE_KEY, JSON.stringify(settings));
  }, [settings]);

  useEffect(() => {
    const w = new Worker(new URL('../lib/retirement.worker.ts', import.meta.url), { type: 'module' });
    w.onmessage = (e: MessageEvent<WorkerResponse>) => {
      if (e.data.id !== reqId.current) return;
      setResponse(e.data);
      setBusy(false);
    };
    worker.current = w;
    return () => w.terminate();
  }, []);

  useEffect(() => {
    setBusy(true);
    const t = setTimeout(() => {
      const msg: WorkerRequest = { id: ++reqId.current, inputs: formInputs };
      worker.current?.postMessage(msg);
    }, 250);
    return () => clearTimeout(t);
  }, [formInputs]);

  const optimized = response?.optimized ?? null;
  const customResult = useMemo<PlanResult | null>(
    () => (mode === 'custom' && custom ? evaluatePlan(custom, formInputs) : null),
    [mode, custom, formInputs],
  );
  const result = mode === 'custom' ? customResult : optimized;
  // Always describe a result with the inputs it was computed for: while the optimizer reruns
  // after an edit, the previous plan stays on screen and must not be read with the new year count.
  const inputs = mode === 'custom' || !response ? formInputs : response.inputs;

  const commitNumber = (key: 'initial' | 'years' | 'feePct', raw: string) => {
    const v = Number(raw.replace(/[$,\s%]/g, ''));
    if (!Number.isFinite(v) || v < 0 || (key === 'initial' && v <= 0)) {
      setDraft((d) => ({ ...d, [key]: String(settings[key]) }));
      return;
    }
    const clean = key === 'years' ? Math.min(60, Math.max(2, Math.round(v))) : v;
    setDraft((d) => ({ ...d, [key]: String(clean) }));
    setSettings((s) => ({ ...s, [key]: clean }));
  };

  const startCustom = () => {
    if (optimized && !custom) setCustom(optimized.strategy);
    setMode('custom');
  };

  const cohort = result && cohortYear !== '' ? result.cohorts.find((c) => c.startYear === cohortYear) : undefined;
  const sortedCohorts = useMemo(
    () => (result ? [...result.cohorts].map((c) => ({ ...c, low: Math.min(...c.monthly) })).sort((a, b) => a.low - b.low) : []),
    [result],
  );
  const fullWindows = result ? result.cohorts.filter((c) => !c.wrapped).length : 0;

  return (
    <div className="retirement">
      <section className="card">
        <div className="card-head">
          <h2>Retirement drawdown plan</h2>
          {busy && <span className="muted small">Optimizing…</span>}
        </div>
        <p className="muted small" style={{ margin: '0 0 12px' }}>
          Enter what you have and how long it must last. The planner searches for the stock/bond glide path and the withdrawal rule that give
          the best income across every historical market since {FIRST_YEAR}, then shows the range of monthly income you'd have received, in
          today's dollars.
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
            <span>Risk tolerance</span>
            <select value={settings.risk} onChange={(e) => setSettings({ ...settings, risk: e.target.value as RiskId })}>
              {RISK_LEVELS.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.label}
                </option>
              ))}
            </select>
          </label>
          <label className="field">
            <span>Income smoothing</span>
            <select value={settings.maxChange} onChange={(e) => setSettings({ ...settings, maxChange: Number(e.target.value) })}>
              {SMOOTHING.map((o) => (
                <option key={o.value} value={o.value}>
                  {o.label}
                </option>
              ))}
            </select>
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

      {!result ? (
        <div className="loading">Running {MARKET_HISTORY.length} historical simulations…</div>
      ) : (
        <>
          <div className="stats" aria-busy={busy}>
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
              <h2>Investment glide path</h2>
              <div className="seg" role="group" aria-label="Plan source">
                <button className={mode === 'optimized' ? 'seg-btn active' : 'seg-btn'} aria-pressed={mode === 'optimized'} onClick={() => setMode('optimized')}>
                  Optimized
                </button>
                <button className={mode === 'custom' ? 'seg-btn active' : 'seg-btn'} aria-pressed={mode === 'custom'} onClick={startCustom} disabled={!optimized}>
                  Customize
                </button>
              </div>
            </div>
            <p className="plan-summary">
              {describeGlide(result.strategy, inputs.years)} Keep the rest in {safeSleeve(result.strategy)}, and rebalance once a year.
            </p>
            {mode === 'custom' && custom && <CustomControls value={custom} onChange={setCustom} onReset={() => optimized && setCustom(optimized.strategy)} />}
            <GlideChart glide={result.glide} bondShare={result.strategy.bondShare} />
          </section>

          <section className="card">
            <div className="card-head">
              <h2>How much to withdraw each year</h2>
            </div>
            <p className="plan-summary">
              At the start of each year, withdraw the amount that would spend your current balance to zero over the years left, assuming a{' '}
              {fmtPct(result.strategy.planningRate)} real return
              {inputs.maxChange > 0 ? `, but change it by no more than ±${fmtPct(inputs.maxChange)} from last year (the final year takes what's left)` : ''}. Strong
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
                ? `Current expenses is your average monthly spending over the last ${expenses.months === 1 ? 'month' : `${expenses.months} months`} of imported transactions.`
                : 'Import transactions to compare against your current monthly expenses.'}
            </p>
          </section>

          {response && <ComparisonTable current={result} mode={mode} optimized={response.optimized} benchmarks={response.benchmarks} />}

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
                The optimizer maximizes a risk-adjusted average of monthly income (a certainty equivalent with constant relative risk aversion),
                weighting shortfalls more heavily the lower your risk tolerance. It only considers paths that hold or reduce stocks over time.
              </li>
              <li>
                History is one path. Future returns, especially for bonds starting from different yields, may be better or worse than any period
                shown. Taxes, Social Security, pensions and other income are not modeled; this is not financial advice.
              </li>
            </ul>
          </section>
        </>
      )}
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

function CustomControls({ value, onChange, onReset }: { value: Strategy; onChange: (s: Strategy) => void; onReset: () => void }) {
  const set = (patch: Partial<Strategy>) => {
    const next = { ...value, ...patch };
    if (patch.equityStart !== undefined && next.equityEnd > next.equityStart) next.equityEnd = next.equityStart;
    if (patch.equityEnd !== undefined && next.equityEnd > next.equityStart) next.equityStart = next.equityEnd;
    onChange(next);
  };
  const slider = (label: string, display: string, input: ReactNode) => (
    <label className="field slider">
      <span>
        {label} <strong>{display}</strong>
      </span>
      {input}
    </label>
  );
  return (
    <div className="custom-controls">
      {slider(
        'Stocks at start',
        fmtPct(value.equityStart),
        <input type="range" min={0} max={1} step={0.05} value={value.equityStart} onChange={(e) => set({ equityStart: Number(e.target.value) })} />,
      )}
      {slider(
        'Stocks at end',
        fmtPct(value.equityEnd),
        <input type="range" min={0} max={1} step={0.05} value={value.equityEnd} onChange={(e) => set({ equityEnd: Number(e.target.value) })} />,
      )}
      {slider(
        'When to de-risk',
        value.curve < 0.8 ? 'Early' : value.curve > 1.25 ? 'Late' : 'Steadily',
        <input type="range" min={-1.5} max={1.5} step={0.1} value={Math.log(value.curve)} onChange={(e) => set({ curve: Math.exp(Number(e.target.value)) })} />,
      )}
      {slider(
        'Safe assets in Treasuries vs T-bills',
        `${fmtPct(value.bondShare)} Treasuries`,
        <input type="range" min={0} max={1} step={0.05} value={value.bondShare} onChange={(e) => set({ bondShare: Number(e.target.value) })} />,
      )}
      {slider(
        'Planning return (real)',
        `${(value.planningRate * 100).toFixed(2)}%`,
        <input type="range" min={0} max={0.06} step={0.0025} value={value.planningRate} onChange={(e) => set({ planningRate: Number(e.target.value) })} />,
      )}
      <button className="secondary" onClick={onReset}>
        Reset to optimized
      </button>
    </div>
  );
}

function ComparisonTable({
  current,
  mode,
  optimized,
  benchmarks,
}: {
  current: PlanResult;
  mode: 'optimized' | 'custom';
  optimized: PlanResult;
  benchmarks: { id: string; label: string; result: PlanResult }[];
}) {
  const rows = [
    { id: 'opt', label: 'Optimized plan', result: optimized, mark: mode === 'optimized' },
    ...(mode === 'custom' ? [{ id: 'custom', label: 'Your custom plan', result: current, mark: true }] : []),
    ...benchmarks.map((b) => ({ ...b, mark: false })),
  ];
  return (
    <section className="card">
      <div className="card-head">
        <h2>Compared with common allocations</h2>
      </div>
      <div className="table-scroll">
        <table className="table">
          <thead>
            <tr>
              <th>Allocation (same withdrawal rule, best planning return for each)</th>
              <th className="num">Risk-adjusted monthly</th>
              <th className="num">Median</th>
              <th className="num">10th pct</th>
              <th className="num">Worst month</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id} className={r.mark ? 'current-row' : undefined}>
                <td>{r.label}</td>
                <td className="num">{fmtMoney(r.result.certaintyEquivalent)}</td>
                <td className="num">{fmtMoney(r.result.overall.p50)}</td>
                <td className="num">{fmtMoney(r.result.overall.p10)}</td>
                <td className="num">{fmtMoney(r.result.overall.min)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="hint">
        "Risk-adjusted monthly" is the steady income you'd value as much as the uncertain one, given your risk tolerance. The optimizer
        maximizes it.
      </p>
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
