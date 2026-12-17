import { useEffect, useMemo, useRef, useState } from 'react';
import type { SankeyLink, SankeyNode } from 'd3-sankey';
import type { FlowGroup, FlowLink, FlowNode } from '../lib/flows';
import { HUB_ID } from '../lib/flows';
import { fmtMoney, fmtMoneyExact, fmtPct } from '../lib/format';

type N = SankeyNode<FlowNode, FlowLink>;
type L = SankeyLink<FlowNode, FlowLink>;

interface Props {
  nodes: FlowNode[];
  links: FlowLink[];
  income: number;
  onNodeClick?: (categoryId: string) => void;
}

interface Tip {
  x: number;
  y: number;
  value: number;
  title: string;
  detail: string;
  group: FlowGroup;
}

const LABEL_GUTTER = 170;
const TOP = 24;
const BOTTOM = 10;
const NODE_WIDTH = 12;
/** Vertical room a two-line label needs; every node gets at least this much. */
const LABEL_SLOT = 32;
/** Gap between neighbouring node slots. */
const GAP = 8;
/** Minimum pixels left for the bars themselves once every label has its slot. */
const MIN_BAR_SHARE = 120;

/** Height a column needs at scale `ky` (value → px). */
function columnHeight(values: number[], ky: number) {
  return values.reduce((a, v) => a + Math.max(v * ky, LABEL_SLOT), 0) + GAP * Math.max(0, values.length - 1);
}

/** Largest scale at which every column fits in `h` pixels. */
function solveScale(columns: number[][], total: number, h: number) {
  let lo = 0;
  let hi = total > 0 ? h / total : 1;
  for (let i = 0; i < 40; i++) {
    const mid = (lo + hi) / 2;
    if (columns.every((c) => columnHeight(c, mid) <= h)) lo = mid;
    else hi = mid;
  }
  return lo;
}

/**
 * Lays out the three-column (sources → hub → destinations) flow chart.
 * Unlike d3-sankey's fixed padding, each node gets a slot at least one label
 * tall with its bar centred in it, so labels are evenly spaced and never
 * collide, and the scale is solved so the busiest column fills the height.
 */
function layoutFlows(nodes: FlowNode[], links: FlowLink[], width: number, height: number) {
  // Every non-hub node has exactly one link, to or from the hub.
  const value = new Map<string, number>();
  for (const l of links) value.set(l.source === HUB_ID ? l.target : l.source, l.value);
  const hubIn = links.filter((l) => l.target === HUB_ID).reduce((a, l) => a + l.value, 0);
  const hubOut = links.filter((l) => l.source === HUB_ID).reduce((a, l) => a + l.value, 0);
  const total = Math.max(hubIn, hubOut);

  const left = nodes.filter((n) => n.group === 'income' || n.group === 'shortfall');
  const right = nodes.filter((n) => n.id !== HUB_ID && !left.includes(n));
  const innerH = height - TOP - BOTTOM;
  const ky = solveScale(
    [left, right].map((col) => col.map((n) => value.get(n.id) ?? 0)),
    total,
    innerH,
  );

  const out: N[] = [];
  const place = (col: FlowNode[], x0: number) => {
    const vals = col.map((n) => value.get(n.id) ?? 0);
    let y = TOP + (innerH - columnHeight(vals, ky)) / 2;
    col.forEach((n, i) => {
      const h = vals[i] * ky;
      const slot = Math.max(h, LABEL_SLOT);
      const y0 = y + (slot - h) / 2;
      out.push({ ...n, value: vals[i], x0, x1: x0 + NODE_WIDTH, y0, y1: y0 + h } as N);
      y += slot + GAP;
    });
  };
  place(left, LABEL_GUTTER);
  place(right, width - LABEL_GUTTER - NODE_WIDTH);
  const hubNode = nodes.find((n) => n.id === HUB_ID);
  if (hubNode) {
    const h = total * ky;
    const y0 = TOP + (innerH - h) / 2;
    const x0 = Math.round((width - NODE_WIDTH) / 2);
    out.push({ ...hubNode, value: total, x0, x1: x0 + NODE_WIDTH, y0, y1: y0 + h } as N);
  }

  const byId = new Map(out.map((n) => [n.id, n]));
  const hub = byId.get(HUB_ID);
  const mid = (n: N) => ((n.y0 ?? 0) + (n.y1 ?? 0)) / 2;
  const laid: L[] = links.map((l) => {
    const s = byId.get(l.source)!;
    const t = byId.get(l.target)!;
    return { ...l, source: s, target: t, width: l.value * ky, y0: mid(s), y1: mid(t) } as L;
  });
  // Stack link ends inside the hub in the order of the nodes they connect to,
  // so ribbons never cross.
  if (hub) {
    const stack = (ls: L[], end: 'y0' | 'y1', other: (l: L) => N) => {
      ls.sort((a, b) => (other(a).y0 ?? 0) - (other(b).y0 ?? 0));
      let y = hub.y0 ?? 0;
      for (const l of ls) {
        l[end] = y + (l.width ?? 0) / 2;
        y += l.width ?? 0;
      }
    };
    stack(laid.filter((l) => (l.target as N).id === HUB_ID), 'y1', (l) => l.source as N);
    stack(laid.filter((l) => (l.source as N).id === HUB_ID), 'y0', (l) => l.target as N);
  }
  return { nodes: out, links: laid };
}

/**
 * A filled ribbon whose vertical thickness stays equal to the link's width
 * along the whole curve. (Stroking a centre line instead makes steep ribbons
 * look pinched and overlap their neighbours.)
 */
function ribbon(l: L) {
  const x0 = (l.source as N).x1 ?? 0;
  const x1 = (l.target as N).x0 ?? 0;
  const xm = (x0 + x1) / 2;
  const half = Math.max(0.75, (l.width ?? 0) / 2);
  const a0 = (l.y0 ?? 0) - half;
  const b0 = (l.y0 ?? 0) + half;
  const a1 = (l.y1 ?? 0) - half;
  const b1 = (l.y1 ?? 0) + half;
  return `M${x0},${a0}C${xm},${a0} ${xm},${a1} ${x1},${a1}L${x1},${b1}C${xm},${b1} ${xm},${b0} ${x0},${b0}Z`;
}

export function SankeyChart({ nodes, links, income, onNodeClick }: Props) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(900);
  const [viewportH, setViewportH] = useState(() => window.innerHeight);
  const [tip, setTip] = useState<Tip | null>(null);
  const [hover, setHover] = useState<string | null>(null);

  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const ro = new ResizeObserver(([entry]) => setWidth(Math.max(640, Math.floor(entry.contentRect.width))));
    ro.observe(el);
    const onResize = () => setViewportH(window.innerHeight);
    window.addEventListener('resize', onResize);
    return () => {
      ro.disconnect();
      window.removeEventListener('resize', onResize);
    };
  }, []);

  // Fit the chart to the screen: roughly the viewport height (leaving room for
  // the page header) and no taller than a pleasant aspect ratio for the width,
  // but always tall enough that every label gets its own slot.
  const leftCount = nodes.filter((n) => n.group === 'income' || n.group === 'shortfall').length;
  const rightCount = nodes.length - leftCount - (nodes.some((n) => n.id === HUB_ID) ? 1 : 0);
  const busiest = Math.max(leftCount, rightCount);
  const minHeight = busiest * LABEL_SLOT + Math.max(0, busiest - 1) * GAP + MIN_BAR_SHARE + TOP + BOTTOM;
  const fitHeight = Math.min(viewportH - 220, width * 0.6);
  const height = Math.round(Math.max(340, minHeight, fitHeight));

  const layout = useMemo(
    () => (nodes.length ? layoutFlows(nodes, links, width, height) : null),
    [nodes, links, width, height],
  );

  if (!layout) return null;
  const pctOfIncome = (v: number) => (income > 0 ? fmtPct(v / income) : '—');

  const showTip = (e: React.PointerEvent | React.FocusEvent, t: Omit<Tip, 'x' | 'y'>) => {
    const box = wrapRef.current!.getBoundingClientRect();
    let x: number;
    let y: number;
    if ('clientX' in e) {
      x = e.clientX - box.left;
      y = e.clientY - box.top;
    } else {
      const r = (e.target as Element).getBoundingClientRect();
      x = r.left + r.width / 2 - box.left;
      y = r.top - box.top;
    }
    setTip({ ...t, x, y });
  };
  const hideTip = () => {
    setTip(null);
    setHover(null);
  };

  const nodeTip = (n: N): Omit<Tip, 'x' | 'y'> => ({
    value: n.value ?? 0,
    title: n.name,
    detail: n.id === HUB_ID ? 'Total inflow' : `${pctOfIncome(n.value ?? 0)} of income`,
    group: n.group,
  });

  return (
    <div className="sankey-wrap" ref={wrapRef} onPointerLeave={hideTip}>
      <svg width={width} height={height} role="img" aria-label="Sankey diagram of income flowing into spending categories and savings">
        <g className="links">
          {layout.links.map((l: L) => {
            const s = l.source as N;
            const t = l.target as N;
            const key = `${s.id}->${t.id}`;
            const dim = hover !== null && hover !== key && s.id !== hover && t.id !== hover;
            return (
              <path
                key={key}
                d={ribbon(l)}
                className={`link g-${l.group}${dim ? ' dim' : ''}${hover === key ? ' hot' : ''}`}
                onPointerMove={(e) => {
                  setHover(key);
                  showTip(e, { value: l.value, title: `${s.name} → ${t.name}`, detail: `${pctOfIncome(l.value)} of income`, group: l.group });
                }}
              />
            );
          })}
        </g>
        <g className="nodes">
          {layout.nodes.map((n) => {
            const x0 = n.x0 ?? 0;
            const x1 = n.x1 ?? 0;
            const y0 = n.y0 ?? 0;
            const y1 = n.y1 ?? 0;
            const isHub = n.id === HUB_ID;
            const isLeft = !isHub && x0 < width / 2;
            const clickable = !!n.categoryId && !!onNodeClick;
            const cy = (y0 + y1) / 2;
            const labelX = isLeft ? x0 - 8 : x1 + 8;
            return (
              <g
                key={n.id}
                className={`node g-${n.group}${clickable ? ' clickable' : ''}`}
                tabIndex={0}
                role={clickable ? 'button' : undefined}
                aria-label={`${n.name}: ${fmtMoney(n.value ?? 0)}`}
                onPointerMove={(e) => {
                  setHover(n.id);
                  showTip(e, nodeTip(n));
                }}
                onFocus={(e) => {
                  setHover(n.id);
                  showTip(e, nodeTip(n));
                }}
                onBlur={hideTip}
                onClick={() => clickable && onNodeClick!(n.categoryId!)}
                onKeyDown={(e) => {
                  if (clickable && (e.key === 'Enter' || e.key === ' ')) {
                    e.preventDefault();
                    onNodeClick!(n.categoryId!);
                  }
                }}
              >
                {/* Generous invisible hit target around the node bar */}
                <rect className="hit" x={x0 - 6} y={y0 - 4} width={x1 - x0 + 12} height={Math.max(8, y1 - y0 + 8)} />
                <rect className="bar" x={x0} y={y0} width={x1 - x0} height={Math.max(2, y1 - y0)} rx={2} />
                {isHub ? (
                  <text x={(x0 + x1) / 2} y={y0 - 10} textAnchor="middle" className="label">
                    <tspan className="name">{n.name}</tspan>
                    <tspan className="value" dx={6}>
                      {fmtMoney(n.value ?? 0)}
                    </tspan>
                  </text>
                ) : (
                  <text x={labelX} y={cy} textAnchor={isLeft ? 'end' : 'start'} className="label">
                    <tspan className="name" x={labelX} dy="-0.2em">
                      {n.name}
                    </tspan>
                    <tspan className="value" x={labelX} dy="1.25em">
                      {fmtMoney(n.value ?? 0)} · {pctOfIncome(n.value ?? 0)}
                    </tspan>
                  </text>
                )}
              </g>
            );
          })}
        </g>
      </svg>
      {tip && (
        <div
          className="tooltip"
          style={{ left: Math.min(tip.x + 14, width - 230), top: Math.max(0, tip.y - 12) }}
          role="status"
        >
          <div className="tip-value">
            <span className={`tip-key g-${tip.group}`} aria-hidden />
            {fmtMoneyExact(tip.value)}
          </div>
          <div className="tip-title">{tip.title}</div>
          <div className="tip-detail">{tip.detail}</div>
        </div>
      )}
    </div>
  );
}
