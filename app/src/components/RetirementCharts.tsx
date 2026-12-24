import { useEffect, useRef, useState, type PointerEvent, type ReactNode } from 'react';
import { fmtMoney, fmtPct } from '../lib/format';

const M = { l: 64, r: 16, t: 14, b: 34 };
const H = 280;

function useWidth(min = 240) {
  const ref = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(720);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setWidth(Math.max(min, Math.floor(e.contentRect.width))));
    ro.observe(el);
    return () => ro.disconnect();
  }, [min]);
  return [ref, width] as const;
}

/** Round tick values from 0 to at least `max`. */
export function niceTicks(max: number, count = 5): number[] {
  if (!(max > 0)) return [0];
  const rough = max / count;
  const mag = Math.pow(10, Math.floor(Math.log10(rough)));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((x) => x >= rough)!;
  const ticks: number[] = [];
  for (let v = 0; v <= max + step * 0.999; v += step) ticks.push(v);
  return ticks;
}

const shortMoney = (n: number) => (n >= 10_000 ? `$${Math.round(n / 1000)}k` : n >= 1000 ? `$${+(n / 1000).toFixed(1)}k` : fmtMoney(n));

function yearTicks(years: number): number[] {
  const step = years <= 12 ? 1 : years <= 25 ? 5 : 5 * Math.ceil(years / 50);
  const out = [1];
  for (let y = step; y <= years; y += step) if (y !== 1) out.push(y);
  return out;
}

interface Frame {
  width: number;
  plotW: number;
  plotH: number;
}

function ChartFrame({
  frame,
  yTicks,
  y,
  fmtY,
  children,
  xAxis,
  label,
  onMove,
  onLeave,
}: {
  frame: Frame;
  yTicks: number[];
  y: (v: number) => number;
  fmtY: (v: number) => string;
  children: ReactNode;
  xAxis: ReactNode;
  label: string;
  onMove?: (px: number) => void;
  onLeave?: () => void;
}) {
  // Pointer events, so dragging a finger along the chart scrubs through it like a mouse does.
  const move = onMove ? (e: PointerEvent<SVGSVGElement>) => onMove(e.clientX - e.currentTarget.getBoundingClientRect().left - M.l) : undefined;
  return (
    <svg
      width={frame.width}
      height={H}
      role="img"
      aria-label={label}
      onPointerDown={move}
      onPointerMove={move}
      onPointerCancel={onLeave}
      onMouseLeave={onLeave}
    >
      <g transform={`translate(${M.l},${M.t})`}>
        {yTicks.map((t) => (
          <g key={t} transform={`translate(0,${y(t)})`}>
            <line className="grid" x2={frame.plotW} />
            <text className="axis-label" x={-8} dy="0.32em" textAnchor="end">
              {fmtY(t)}
            </text>
          </g>
        ))}
        {children}
        <g transform={`translate(0,${frame.plotH})`}>{xAxis}</g>
      </g>
    </svg>
  );
}

function XYears({ years, x }: { years: number; x: (t: number) => number }) {
  return (
    <>
      <line className="axis" x1={x(0) - 4} x2={x(years - 1) + 4} />
      {yearTicks(years).map((yr) => (
        <text key={yr} className="axis-label" x={x(yr - 1)} y={20} textAnchor="middle">
          {yr === 1 ? 'Year 1' : yr}
        </text>
      ))}
    </>
  );
}

function Tooltip({ x, y, children, width }: { x: number; y: number; children: ReactNode; width: number }) {
  const left = Math.min(Math.max(8, x + 14), width - 210);
  return (
    <div className="tooltip" style={{ left, top: y }}>
      {children}
    </div>
  );
}

/* ---------- Glide path (stacked area) ---------- */

export function GlideChart({ glide, bondShare }: { glide: number[]; bondShare: number }) {
  const [ref, width] = useWidth();
  const [hover, setHover] = useState<number | null>(null);
  const plotW = width - M.l - M.r;
  const plotH = H - M.t - M.b;
  const n = glide.length;
  const x = (t: number) => (n > 1 ? (t / (n - 1)) * plotW : plotW / 2);
  const y = (v: number) => plotH - v * plotH;
  const layers = [
    { key: 'stocks', name: 'Stocks', cls: 's-stocks', lo: () => 0, hi: (t: number) => glide[t] },
    { key: 'bonds', name: '10-yr Treasuries', cls: 's-bonds', lo: (t: number) => glide[t], hi: (t: number) => glide[t] + (1 - glide[t]) * bondShare },
    { key: 'bills', name: 'T-bills (cash)', cls: 's-bills', lo: (t: number) => glide[t] + (1 - glide[t]) * bondShare, hi: () => 1 },
  ].filter((l) => glide.some((_, t) => l.hi(t) - l.lo(t) > 0.001));
  const area = (lo: (t: number) => number, hi: (t: number) => number) => {
    const top = glide.map((_, t) => `${x(t)},${y(hi(t))}`);
    const bot = glide.map((_, t) => `${x(t)},${y(lo(t))}`).reverse();
    return `M${top.join('L')}L${bot.join('L')}Z`;
  };
  const onMove = (px: number) => setHover(Math.round(Math.min(Math.max(px / plotW, 0), 1) * (n - 1)));
  return (
    <div className="chart-wrap" ref={ref}>
      <ul className="legend" aria-label="Legend">
        {layers.map((l) => (
          <li key={l.key}>
            <span className={`swatch ${l.cls}`} />
            {l.name}
          </li>
        ))}
      </ul>
      <ChartFrame
        frame={{ width, plotW, plotH }}
        yTicks={[0, 0.25, 0.5, 0.75, 1]}
        y={y}
        fmtY={fmtPct}
        label="Asset allocation by year of retirement"
        xAxis={<XYears years={n} x={x} />}
        onMove={onMove}
        onLeave={() => setHover(null)}
      >
        {layers.map((l) => (
          <path key={l.key} className={`area ${l.cls}`} d={area(l.lo, l.hi)} />
        ))}
        {/* 2px surface seams between stacked layers */}
        {layers.slice(1).map((l) => (
          <polyline key={l.key} className="seam" points={glide.map((_, t) => `${x(t)},${y(l.lo(t))}`).join(' ')} />
        ))}
        {hover !== null && <line className="crosshair" x1={x(hover)} x2={x(hover)} y2={plotH} />}
      </ChartFrame>
      {hover !== null && (
        <Tooltip x={x(hover) + M.l} y={M.t + 30} width={width}>
          <div className="tip-title">Year {hover + 1}</div>
          {layers.map((l) => (
            <div key={l.key} className="tip-row">
              <span className={`tip-key ${l.cls}`} />
              {l.name}
              <strong>{fmtPct(l.hi(hover) - l.lo(hover))}</strong>
            </div>
          ))}
        </Tooltip>
      )}
    </div>
  );
}

/* ---------- Withdrawal fan chart ---------- */

export interface Band {
  p10: number;
  p25: number;
  p50: number;
  p75: number;
  p90: number;
}

export function FanChart({ bands, highlight, highlightLabel }: { bands: Band[]; highlight?: number[]; highlightLabel?: string }) {
  const [ref, width] = useWidth();
  const [hover, setHover] = useState<number | null>(null);
  const plotW = width - M.l - M.r;
  const plotH = H - M.t - M.b;
  const n = bands.length;
  const max = Math.max(...bands.map((b) => b.p90), ...(highlight ?? [0]));
  const ticks = niceTicks(max);
  const top = ticks[ticks.length - 1] || 1;
  const x = (t: number) => (n > 1 ? (t / (n - 1)) * plotW : plotW / 2);
  const y = (v: number) => plotH - (v / top) * plotH;
  const band = (lo: keyof Band, hi: keyof Band) =>
    `M${bands.map((b, t) => `${x(t)},${y(b[hi])}`).join('L')}L${bands
      .map((b, t) => `${x(t)},${y(b[lo])}`)
      .reverse()
      .join('L')}Z`;
  const line = (vals: number[]) => vals.map((v, t) => `${x(t)},${y(v)}`).join(' ');
  const onMove = (px: number) => setHover(Math.round(Math.min(Math.max(px / plotW, 0), 1) * (n - 1)));
  const b = hover !== null ? bands[hover] : null;
  return (
    <div className="chart-wrap" ref={ref}>
      <ul className="legend" aria-label="Legend">
        <li>
          <span className="swatch fan-outer" />
          10th–90th percentile
        </li>
        <li>
          <span className="swatch fan-inner" />
          25th–75th
        </li>
        <li>
          <span className="tip-key fan-median" />
          Median
        </li>
        {highlight && (
          <li>
            <span className="tip-key fan-highlight" />
            {highlightLabel}
          </li>
        )}
      </ul>
      <ChartFrame
        frame={{ width, plotW, plotH }}
        yTicks={ticks}
        y={y}
        fmtY={shortMoney}
        label="Monthly withdrawal by year of retirement, percentiles across historical start years"
        xAxis={<XYears years={n} x={x} />}
        onMove={onMove}
        onLeave={() => setHover(null)}
      >
        <path className="fan-outer" d={band('p10', 'p90')} />
        <path className="fan-inner" d={band('p25', 'p75')} />
        <polyline className="fan-median" points={line(bands.map((b) => b.p50))} />
        {highlight && <polyline className="fan-highlight" points={line(highlight)} />}
        {hover !== null && (
          <>
            <line className="crosshair" x1={x(hover)} x2={x(hover)} y2={plotH} />
            <circle className="dot fan-median-dot" cx={x(hover)} cy={y(bands[hover].p50)} r={4} />
            {highlight && <circle className="dot fan-highlight-dot" cx={x(hover)} cy={y(highlight[hover])} r={4} />}
          </>
        )}
      </ChartFrame>
      {b && hover !== null && (
        <Tooltip x={x(hover) + M.l} y={M.t + 30} width={width}>
          <div className="tip-title">Year {hover + 1}, monthly</div>
          {highlight && (
            <div className="tip-row">
              {highlightLabel}
              <strong>{fmtMoney(highlight[hover])}</strong>
            </div>
          )}
          {(
            [
              ['90th pct', b.p90],
              ['75th', b.p75],
              ['Median', b.p50],
              ['25th', b.p25],
              ['10th pct', b.p10],
            ] as const
          ).map(([k, v]) => (
            <div key={k} className={k === 'Median' ? 'tip-row strong' : 'tip-row'}>
              {k}
              <strong>{fmtMoney(v)}</strong>
            </div>
          ))}
        </Tooltip>
      )}
    </div>
  );
}

/* ---------- Histogram ---------- */

export function Histogram({
  bins,
  total,
  markers,
}: {
  bins: { from: number; to: number; count: number }[];
  total: number;
  markers: { label: string; value: number; accent?: boolean }[];
}) {
  const [ref, width] = useWidth();
  const [hover, setHover] = useState<number | null>(null);
  const plotW = width - M.l - M.r;
  const plotH = H - M.t - M.b;
  if (!bins.length) return null;
  // Widen the axis, a whole bin at a time, so every marker (e.g. current expenses) is on the chart.
  const binW = bins[0].to - bins[0].from;
  const vals = markers.map((m) => m.value).filter(Number.isFinite);
  const lo = Math.min(bins[0].from, Math.floor(Math.min(...vals, Infinity) / binW) * binW);
  const hi = Math.max(bins[bins.length - 1].to, (Math.floor(Math.max(...vals, -Infinity) / binW) + 1) * binW);
  const x = (v: number) => ((v - lo) / (hi - lo)) * plotW;
  const maxShare = Math.max(...bins.map((b) => b.count / total));
  const ticks = niceTicks(maxShare * 100, 4).map((t) => t / 100);
  const top = ticks[ticks.length - 1] || 1;
  const y = (v: number) => plotH - (v / top) * plotH;
  const bw = (binW / (hi - lo)) * plotW;
  const xTicks = niceTicks(hi, 6).filter((t) => t >= lo && t <= hi);
  return (
    <div className="chart-wrap" ref={ref}>
      <ChartFrame
        frame={{ width, plotW, plotH }}
        yTicks={ticks}
        y={y}
        fmtY={(v) => `${Math.round(v * 100)}%`}
        label="Distribution of monthly withdrawals across all historical sequences and years"
        xAxis={
          <>
            <line className="axis" x2={plotW} />
            {xTicks.map((t) => (
              <text key={t} className="axis-label" x={x(t)} y={20} textAnchor="middle">
                {shortMoney(t)}
              </text>
            ))}
          </>
        }
      >
        {bins.map((b, i) => {
          const h = plotH - y(b.count / total);
          const r = Math.min(4, h, (bw - 2) / 2);
          const x0 = x(b.from) + 1;
          const w = Math.max(1, bw - 2);
          const y0 = plotH - h;
          return (
            <g key={i} onMouseEnter={() => setHover(i)} onMouseLeave={() => setHover(null)}>
              {h > 0 && (
                <path
                  className={hover === i ? 'bar hist-bar hot' : 'bar hist-bar'}
                  d={`M${x0},${plotH}V${y0 + r}Q${x0},${y0} ${x0 + r},${y0}H${x0 + w - r}Q${x0 + w},${y0} ${x0 + w},${y0 + r}V${plotH}Z`}
                />
              )}
              <rect className="hit" x={x(b.from)} y={0} width={bw} height={plotH} />
            </g>
          );
        })}
        {markers.map((m) => (
          <g key={m.label} transform={`translate(${x(m.value)},0)`} className={m.accent ? 'marker accent' : 'marker'}>
            <line y1={0} y2={plotH} />
            {/* Vertical label reading bottom-to-top, just left of the line, hanging from the top. */}
            <text transform="rotate(-90)" x={-4} y={-5} textAnchor="end">
              {m.label} {shortMoney(m.value)}
            </text>
          </g>
        ))}
      </ChartFrame>
      {hover !== null && (
        <Tooltip x={M.l + x(bins[hover].from) + bw / 2} y={M.t + 30} width={width}>
          <div className="tip-value">{fmtPct(bins[hover].count / total)} of months</div>
          <div className="tip-detail">
            {fmtMoney(bins[hover].from)} – {hover === bins.length - 1 ? 'and up' : fmtMoney(bins[hover].to)} per month
          </div>
        </Tooltip>
      )}
    </div>
  );
}
