import { useEffect, useRef, useState } from 'react';
import type { FlowGroup, MonthPoint } from '../lib/flows';
import { fmtMoney, fmtMoneyExact } from '../lib/format';

interface Props {
  title: string;
  subtitle: string;
  group: FlowGroup;
  points: MonthPoint[];
  onViewTransactions?: () => void;
  /** When set, tapping a month's bar opens that month's transactions. */
  onViewMonth?: (month: string) => void;
  onClose: () => void;
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const monthLabel = (key: string) => {
  const [y, m] = key.split('-').map(Number);
  return { short: MONTHS[m - 1], long: `${MONTHS[m - 1]} ${y}`, year: y, m };
};

/** Rounds a max value up to a tidy axis step (1, 2, 2.5, 5 × 10^n). */
function niceStep(range: number, ticks: number) {
  const raw = range / ticks || 1;
  const pow = 10 ** Math.floor(Math.log10(raw));
  const f = raw / pow;
  return (f <= 1 ? 1 : f <= 2 ? 2 : f <= 2.5 ? 2.5 : f <= 5 ? 5 : 10) * pow;
}

const fmtAxis = (n: number) => {
  const a = Math.abs(n);
  const s = a >= 1e6 ? `${+(a / 1e6).toFixed(1)}M` : a >= 1e3 ? `${+(a / 1e3).toFixed(1)}k` : `${a}`;
  return `${n < 0 ? '−' : ''}$${s}`;
};

const PAD = { top: 16, right: 12, bottom: 34, left: 56 };
const HEIGHT = 240;

export function MonthlyChart({ title, subtitle, group, points, onViewTransactions, onViewMonth, onClose }: Props) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(640);
  const [active, setActive] = useState<number | null>(null);

  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const ro = new ResizeObserver(([entry]) => setWidth(Math.max(280, Math.floor(entry.contentRect.width))));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  useEffect(() => setActive(null), [points]);

  const n = points.length;
  const values = points.map((p) => p.value);
  const total = values.reduce((a, v) => a + v, 0);
  const avg = n ? total / n : 0;
  const hi = Math.max(0, ...values);
  const lo = Math.min(0, ...values);
  const step = niceStep(hi - lo, 4);
  const yMax = Math.ceil(hi / step) * step || step;
  const yMin = Math.floor(lo / step) * step;
  const ticks: number[] = [];
  for (let v = yMin; v <= yMax + step / 2; v += step) ticks.push(Math.round(v * 100) / 100);

  const plotW = width - PAD.left - PAD.right;
  const plotH = HEIGHT - PAD.top - PAD.bottom;
  const y = (v: number) => PAD.top + ((yMax - v) / (yMax - yMin)) * plotH;
  const band = n ? plotW / n : plotW;
  const gap = Math.min(8, band * 0.25);
  const barW = Math.max(2, band - gap);
  const labelEvery = Math.max(1, Math.ceil(44 / band));
  const r = Math.min(4, barW / 2);

  // Bar with rounded data end (away from the zero baseline), square at the baseline.
  const barPath = (i: number, v: number) => {
    const x0 = PAD.left + i * band + gap / 2;
    const x1 = x0 + barW;
    const yz = y(0);
    const yv = y(v);
    const h = Math.abs(yz - yv);
    if (h < 0.5) return `M${x0},${yz - 0.5}H${x1}V${yz + 0.5}H${x0}Z`;
    const rr = Math.min(r, h);
    if (v >= 0) return `M${x0},${yz}V${yv + rr}Q${x0},${yv} ${x0 + rr},${yv}H${x1 - rr}Q${x1},${yv} ${x1},${yv + rr}V${yz}Z`;
    return `M${x0},${yz}V${yv - rr}Q${x0},${yv} ${x0 + rr},${yv}H${x1 - rr}Q${x1},${yv} ${x1},${yv - rr}V${yz}Z`;
  };

  const sel = active !== null ? points[active] : null;
  const tipX = active !== null ? PAD.left + active * band + band / 2 : 0;

  return (
    <section className="card monthly" aria-label={`${title} by month`}>
      <div className="card-head">
        <div>
          <h2 className="monthly-title">
            <span className={`tip-key g-${group}`} aria-hidden />
            {title}
          </h2>
          <div className="monthly-sub">{subtitle}</div>
        </div>
        <div className="monthly-actions">
          {onViewTransactions && (
            <button className="ghost" onClick={onViewTransactions}>
              View transactions
            </button>
          )}
          <button className="icon-btn" onClick={onClose} aria-label="Close monthly chart">
            ✕
          </button>
        </div>
      </div>

      <div className="monthly-stats">
        <div>
          <span className="stat-label">Monthly average</span>
          <strong>{fmtMoney(avg)}</strong>
        </div>
        <div>
          <span className="stat-label">Total</span>
          <strong>{fmtMoney(total)}</strong>
        </div>
        <div>
          <span className="stat-label">Months</span>
          <strong>{n}</strong>
        </div>
      </div>

      <div className="monthly-wrap" ref={wrapRef} onPointerLeave={() => setActive(null)}>
        {n === 0 ? (
          <p className="muted">No data in this range.</p>
        ) : (
          <svg width={width} height={HEIGHT} role="img" aria-label={`Bar chart of ${title} for each month`}>
            <g className="m-grid">
              {ticks.map((t) => (
                <g key={t}>
                  <line x1={PAD.left} x2={width - PAD.right} y1={y(t)} y2={y(t)} className={t === 0 ? 'zero' : undefined} />
                  <text x={PAD.left - 8} y={y(t)} dy="0.32em" textAnchor="end">
                    {fmtAxis(t)}
                  </text>
                </g>
              ))}
            </g>
            <g className={`m-bars g-${group}`}>
              {points.map((p, i) => (
                <path
                  key={p.month}
                  d={barPath(i, p.value)}
                  className={`${p.value < 0 ? 'neg' : ''}${active !== null && active !== i ? ' dim' : ''}`}
                />
              ))}
            </g>
            {n > 1 && (
              <g className="m-avg">
                <line x1={PAD.left} x2={width - PAD.right} y1={y(avg)} y2={y(avg)} />
              </g>
            )}
            <g className="m-xlabels">
              {points.map((p, i) => {
                if (i % labelEvery !== 0) return null;
                const l = monthLabel(p.month);
                const showYear = i === 0 || l.m === 1 || (labelEvery > 1 && l.m <= labelEvery);
                const x = PAD.left + i * band + band / 2;
                return (
                  <text key={p.month} x={x} y={HEIGHT - PAD.bottom + 16} textAnchor="middle">
                    <tspan>{l.short}</tspan>
                    {showYear && (
                      <tspan x={x} dy="1.2em" className="yr">
                        {l.year}
                      </tspan>
                    )}
                  </text>
                );
              })}
            </g>
            {/* Full-height hit targets, one per month, so taps land easily. */}
            <g className="m-hits">
              {points.map((p, i) => (
                <rect
                  key={p.month}
                  x={PAD.left + i * band}
                  y={PAD.top}
                  width={band}
                  height={plotH}
                  tabIndex={0}
                  role={onViewMonth ? 'button' : undefined}
                  aria-label={`${monthLabel(p.month).long}: ${fmtMoneyExact(p.value)}${onViewMonth ? ', view transactions' : ''}`}
                  style={onViewMonth ? { cursor: 'pointer' } : undefined}
                  onClick={onViewMonth ? () => onViewMonth(p.month) : undefined}
                  onKeyDown={
                    onViewMonth
                      ? (e) => {
                          if (e.key === 'Enter' || e.key === ' ') {
                            e.preventDefault();
                            onViewMonth(p.month);
                          }
                        }
                      : undefined
                  }
                  onPointerMove={() => setActive(i)}
                  onPointerDown={() => setActive(i)}
                  onFocus={() => setActive(i)}
                  onBlur={() => setActive(null)}
                />
              ))}
            </g>
          </svg>
        )}
        {sel && (
          <div
            className="tooltip"
            role="status"
            style={{ left: Math.max(0, Math.min(tipX + 12, width - 180)), top: Math.max(0, Math.min(y(Math.max(sel.value, 0)), HEIGHT - 90) - 8) }}
          >
            <div className="tip-value">
              <span className={`tip-key g-${group}`} aria-hidden />
              {fmtMoneyExact(sel.value)}
            </div>
            <div className="tip-title">{monthLabel(sel.month).long}</div>
            <div className="tip-detail">
              {n > 1 && Math.abs(sel.value - avg) >= 1
                ? `${sel.value >= avg ? '+' : '−'}${fmtMoney(Math.abs(sel.value - avg))} vs. average`
                : n > 1 ? 'Same as average' : ''}
            </div>
          </div>
        )}
      </div>
      {n > 0 && (
        <p className="hint">
          {n > 1 ? 'Dashed line: monthly average. ' : ''}
          {onViewMonth ? 'Tap a bar to see that month’s transactions.' : 'Tap a bar for its exact value.'}
        </p>
      )}
    </section>
  );
}
