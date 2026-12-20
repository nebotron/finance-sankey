import { useEffect, useMemo, useRef, useState } from 'react';
import type { SankeyLink, SankeyNode } from 'd3-sankey';
import type { FlowGroup, FlowLink, FlowNode } from '../lib/flows';
import { HUB_ID } from '../lib/flows';
import { fmtMoney, fmtPct } from '../lib/format';

type N = SankeyNode<FlowNode, FlowLink>;
type L = SankeyLink<FlowNode, FlowLink>;

interface Props {
  nodes: FlowNode[];
  links: FlowLink[];
  income: number;
  /** Called when a node or link is tapped, with the element's key and display info. */
  onSelect?: (sel: SankeySelection) => void;
  selectedKey?: string | null;
}

export interface SankeySelection {
  /** Node id, or `source->target` for a link. */
  key: string;
  /** The node whose values the selection represents (a link's non-hub end). */
  nodeId: string;
  title: string;
  group: FlowGroup;
}

/** Bounds for the room kept either side of the chart for the outer columns' labels. */
const MIN_GUTTER = 90;
const MAX_GUTTER = 260;

let measureCtx: CanvasRenderingContext2D | null | undefined;
/** Rendered width of `text` in the page's font, at the given size and weight. */
function textWidth(text: string, size: number, weight: number) {
  if (measureCtx === undefined) measureCtx = document.createElement('canvas').getContext('2d');
  if (!measureCtx) return text.length * size * 0.6;
  measureCtx.font = `${weight} ${size}px ${getComputedStyle(document.body).fontFamily}`;
  return measureCtx.measureText(text).width;
}
const TOP = 24;
const BOTTOM = 24;
const NODE_WIDTH = 12;
/** Vertical room a two-line label needs. */
const TWO_LINE_SLOT = 32;
/** Vertical room a one-line label needs. */
const ONE_LINE_SLOT = 16;
/** Smallest chart height, however little room the screen has. */
const MIN_HEIGHT = 260;

/** How much room each node reserves for its label, and how labels are drawn. */
interface Spacing {
  slot: number;
  gap: number;
  mode: 'two-line' | 'one-line';
}

/**
 * Picks label spacing for a chart of inner height `innerH` whose busiest
 * column has `busiest` nodes: two-line labels when they fit, otherwise
 * one-line labels, squeezed as tight as needed. Some height is always kept
 * for the bars themselves.
 */
function chooseSpacing(innerH: number, busiest: number): Spacing {
  if (busiest <= 1) return { slot: TWO_LINE_SLOT, gap: 8, mode: 'two-line' };
  const forLabels = innerH - Math.min(120, innerH * 0.35);
  const twoLine = busiest * TWO_LINE_SLOT + (busiest - 1) * 8;
  if (twoLine <= forLabels) return { slot: TWO_LINE_SLOT, gap: 8, mode: 'two-line' };
  const gap = 4;
  const slot = Math.max(0, Math.min(ONE_LINE_SLOT, (forLabels - (busiest - 1) * gap) / busiest));
  return { slot, gap, mode: 'one-line' };
}

/** Vertical room kept above a branch node's bar for its one-line label. */
const BRANCH_LABEL = 20;

/** A node's share of its column: its value, plus any room kept above it for a label. */
interface Cell {
  v: number;
  extra: number;
}

/** Height of a node's slot at scale `ky`: beside-the-bar labels need a minimum height; above-the-bar labels add theirs. */
function slotHeight(c: Cell, ky: number, sp: Spacing) {
  return c.extra ? c.v * ky + c.extra : Math.max(c.v * ky, sp.slot);
}

/** Height a column needs at scale `ky` (value → px). */
function columnHeight(cells: Cell[], ky: number, sp: Spacing) {
  return cells.reduce((a, c) => a + slotHeight(c, ky, sp), 0) + sp.gap * Math.max(0, cells.length - 1);
}

/** Largest scale at which every column fits in `h` pixels. */
function solveScale(columns: Cell[][], h: number, sp: Spacing) {
  const biggest = Math.max(0, ...columns.map((c) => c.reduce((a, x) => a + x.v, 0)));
  let lo = 0;
  let hi = biggest > 0 ? h / biggest : 1;
  for (let i = 0; i < 40; i++) {
    const mid = (lo + hi) / 2;
    if (columns.every((c) => columnHeight(c, mid, sp) <= h)) lo = mid;
    else hi = mid;
  }
  return lo;
}

/** Ids of nodes that have nested categories further from the hub. */
function branchIds(nodes: FlowNode[], links: FlowLink[]) {
  const col = new Map(nodes.map((n) => [n.id, n.column]));
  const out = new Set<string>();
  for (const l of links) {
    if (l.source === HUB_ID || l.target === HUB_ID) continue;
    const a = col.get(l.source) ?? 0;
    const b = col.get(l.target) ?? 0;
    out.add(Math.abs(a) < Math.abs(b) ? l.source : l.target);
  }
  return out;
}

/**
 * Moves every node without nested categories (Taxes, Saved, a lone top-level
 * category) to the outermost column on its side, so leaf labels all sit in
 * the empty gutters and only branch nodes remain in the inner columns.
 */
function pushLeavesOut(nodes: FlowNode[], links: FlowLink[]) {
  const branches = branchIds(nodes, links);
  const lo = Math.min(0, ...nodes.map((n) => n.column));
  const hi = Math.max(0, ...nodes.map((n) => n.column));
  return nodes.map((n) => (n.column === 0 || branches.has(n.id) ? n : { ...n, column: n.column < 0 ? lo : hi }));
}

/**
 * Lays out the flow chart in columns (income side, hub, spending side, with
 * nested categories in further columns). Unlike d3-sankey's fixed padding,
 * each node gets a slot at least one label tall with its bar centred in it,
 * so labels are evenly spaced and never collide, and the scale is solved so
 * the busiest column fills the height. Leaves sit in the outer columns with
 * their labels in the gutters; branch nodes in inner columns carry their
 * label above the bar, clear of the ribbons. Each node starts level with
 * where its ribbon meets its parent (or the hub), and nodes are then nudged
 * apart to remove overlaps.
 */
function layoutFlows(
  nodes: FlowNode[],
  links: FlowLink[],
  width: number,
  height: number,
  sp: Spacing,
  gutter: { left: number; right: number },
) {
  const inflow = new Map<string, number>();
  const outflow = new Map<string, number>();
  for (const l of links) {
    outflow.set(l.source, (outflow.get(l.source) ?? 0) + l.value);
    inflow.set(l.target, (inflow.get(l.target) ?? 0) + l.value);
  }
  const valueOf = (id: string) => Math.max(inflow.get(id) ?? 0, outflow.get(id) ?? 0);
  const branches = branchIds(nodes, links);
  const extraOf = (n: FlowNode) => (n.column !== 0 && branches.has(n.id) ? BRANCH_LABEL : 0);
  // The neighbouring node one step closer to the hub, for nested categories.
  const parentOf = new Map<string, string>();
  for (const l of links) {
    if (l.target === HUB_ID || l.source === HUB_ID) continue;
    const s = nodes.find((n) => n.id === l.source)!;
    const t = nodes.find((n) => n.id === l.target)!;
    if (Math.abs(t.column) > Math.abs(s.column)) parentOf.set(t.id, s.id);
    else parentOf.set(s.id, t.id);
  }

  const columns = new Map<number, FlowNode[]>();
  for (const n of nodes) columns.set(n.column, [...(columns.get(n.column) ?? []), n]);
  const colKeys = [...columns.keys()].sort((a, b) => a - b);
  const innerH = height - TOP - BOTTOM;
  const ky = solveScale(
    colKeys.filter((c) => c !== 0).map((c) => columns.get(c)!.map((n) => ({ v: valueOf(n.id), extra: extraOf(n) }))),
    innerH,
    sp,
  );
  const minCol = colKeys[0] ?? 0;
  const maxCol = colKeys[colKeys.length - 1] ?? 0;
  const step = maxCol > minCol ? (width - gutter.left - gutter.right - NODE_WIDTH) / (maxCol - minCol) : 0;
  const xOf = (col: number) => Math.round(gutter.left + (col - minCol) * step);

  // Where each node's ribbon meets its parent: children stack down the
  // parent's edge in node order.
  const meetY = new Map<string, number>();
  const placeChildren = (parent: N) => {
    for (const side of [-1, 1]) {
      let y = parent.y0 ?? 0;
      for (const n of nodes) {
        if (Math.sign(n.column) !== side || (parentOf.get(n.id) ?? HUB_ID) !== parent.id) continue;
        const h = valueOf(n.id) * ky;
        meetY.set(n.id, y + h / 2);
        y += h;
      }
    }
  };

  const placed = new Map<string, N>();
  // Columns nearest the hub first, so parents are placed before their children.
  for (const col of [...colKeys].sort((a, b) => Math.abs(a) - Math.abs(b))) {
    const list = columns.get(col)!;
    const x0 = xOf(col);
    const slots = list.map((n) => {
      const h = valueOf(n.id) * ky;
      const extra = extraOf(n);
      return { n, h, extra, slot: slotHeight({ v: valueOf(n.id), extra }, ky, sp) };
    });
    const total = slots.reduce((a, s) => a + s.slot, 0) + sp.gap * Math.max(0, slots.length - 1);
    // Top of each slot: the hub centred; every other node level with where its
    // ribbon meets its parent, with overlaps then removed.
    const tops: number[] = [];
    let y = TOP + (innerH - total) / 2;
    for (const s of slots) {
      const m = meetY.get(s.n.id);
      tops.push(col !== 0 && m !== undefined ? m - (s.slot - s.extra) / 2 - s.extra : y);
      y += s.slot + sp.gap;
    }
    if (col !== 0) {
      // Push down past overlaps, then back up from the bottom edge.
      let next = TOP;
      for (let i = 0; i < tops.length; i++) {
        tops[i] = Math.max(tops[i], next);
        next = tops[i] + slots[i].slot + sp.gap;
      }
      let limit = TOP + innerH;
      for (let i = tops.length - 1; i >= 0; i--) {
        tops[i] = Math.min(tops[i], limit - slots[i].slot);
        limit = tops[i] - sp.gap;
      }
    }
    slots.forEach((s, i) => {
      const y0 = tops[i] + s.extra + (s.slot - s.extra - s.h) / 2;
      placed.set(s.n.id, { ...s.n, value: valueOf(s.n.id), x0, x1: x0 + NODE_WIDTH, y0, y1: y0 + s.h } as N);
    });
    for (const s of slots) placeChildren(placed.get(s.n.id)!);
  }

  const laid: L[] = links.map(
    (l) => ({ ...l, source: placed.get(l.source)!, target: placed.get(l.target)!, width: l.value * ky }) as L,
  );
  // Stack each node's link ends in the order of the nodes they lead to, so ribbons never cross.
  for (const n of placed.values()) {
    const stack = (ls: L[], end: 'y0' | 'y1', other: (l: L) => N) => {
      ls.sort((a, b) => (other(a).y0 ?? 0) - (other(b).y0 ?? 0));
      let y = n.y0 ?? 0;
      for (const l of ls) {
        l[end] = y + (l.width ?? 0) / 2;
        y += l.width ?? 0;
      }
    };
    stack(laid.filter((l) => l.source === n), 'y0', (l) => l.target as N);
    stack(laid.filter((l) => l.target === n), 'y1', (l) => l.source as N);
  }
  return { nodes: [...placed.values()], links: laid, branches };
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

export function SankeyChart({ nodes: rawNodes, links, income, onSelect, selectedKey = null }: Props) {
  const nodes = useMemo(() => pushLeavesOut(rawNodes, links), [rawNodes, links]);
  const wrapRef = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(900);
  const [avail, setAvail] = useState(() => window.innerHeight - 220);

  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const ro = new ResizeObserver(([entry]) => setWidth(Math.max(640, Math.floor(entry.contentRect.width))));
    ro.observe(el);
    // Room left on screen for the chart once the card is scrolled to sit just
    // under the sticky top bar: the window, less the bar, the card's heading
    // above the chart and the card's padding below it.
    const measure = () => {
      const card = el.closest('.card');
      const bar = document.querySelector('.topbar')?.getBoundingClientRect().height ?? 0;
      const above = card ? el.getBoundingClientRect().top - card.getBoundingClientRect().top : 80;
      const below = card ? parseFloat(getComputedStyle(card).paddingBottom) || 0 : 24;
      setAvail(Math.floor(window.innerHeight - bar - above - below - 16));
    };
    measure();
    window.addEventListener('resize', measure);
    return () => {
      ro.disconnect();
      window.removeEventListener('resize', measure);
    };
  }, []);

  // Fit the chart to the screen: the room measured above, and no taller than a
  // pleasant aspect ratio for the width. Labels tighten to fit, never the reverse.
  const perColumn = new Map<number, number>();
  for (const n of nodes) if (n.column !== 0) perColumn.set(n.column, (perColumn.get(n.column) ?? 0) + 1);
  const busiest = Math.max(0, ...perColumn.values());
  const height = Math.round(Math.max(MIN_HEIGHT, Math.min(avail, width * 0.6)));
  const spacing = useMemo(() => chooseSpacing(height - TOP - BOTTOM, busiest), [height, busiest]);

  // Keep just enough room either side for the outermost columns' labels.
  const gutter = useMemo(() => {
    const inflow = new Map<string, number>();
    const outflow = new Map<string, number>();
    for (const l of links) {
      outflow.set(l.source, (outflow.get(l.source) ?? 0) + l.value);
      inflow.set(l.target, (inflow.get(l.target) ?? 0) + l.value);
    }
    const labelWidth = (n: FlowNode) => {
      const v = Math.max(inflow.get(n.id) ?? 0, outflow.get(n.id) ?? 0);
      const name = textWidth(n.name, spacing.mode === 'two-line' ? 13 : 12, 600);
      if (spacing.mode === 'one-line') return name + 6 + textWidth(fmtMoney(v), 11, 400);
      return Math.max(name, textWidth(`${fmtMoney(v)} · ${income > 0 ? fmtPct(v / income) : '—'}`, 12, 400));
    };
    const cols = nodes.map((n) => n.column);
    const side = (col: number) =>
      Math.round(
        Math.min(MAX_GUTTER, Math.max(MIN_GUTTER, ...nodes.filter((n) => n.column === col).map(labelWidth)) + 16),
      );
    return { left: side(Math.min(0, ...cols)), right: side(Math.max(0, ...cols)) };
  }, [nodes, links, income, spacing.mode]);

  const layout = useMemo(
    () => (nodes.length ? layoutFlows(nodes, links, width, height, spacing, gutter) : null),
    [nodes, links, width, height, spacing, gutter],
  );

  if (!layout) return null;
  const pctOfIncome = (v: number) => (income > 0 ? fmtPct(v / income) : '—');

  // Labels drawn above bars (the hub's and branch nodes') share rows across
  // columns. Where two would touch, drop the amount from the one nearer the
  // hub, then from the other; the amount is still in the node's aria-label
  // and its selection details.
  const nameOnly = new Set<string>();
  {
    const above = layout.nodes.filter((n) => n.id === HUB_ID || layout.branches.has(n.id));
    const span = (n: N) => {
      const w =
        textWidth(n.name, 13, 600) + (nameOnly.has(n.id) ? 0 : 6 + textWidth(fmtMoney(n.value ?? 0), 12, 400));
      const x = n.column < 0 ? (n.x0 ?? 0) : (n.x1 ?? 0);
      return n.column < 0 ? [x, x + w] : [x - w, x];
    };
    const touch = (a: N, b: N) => {
      if (Math.abs((a.y0 ?? 0) - (b.y0 ?? 0)) >= 18) return false;
      const [a0, a1] = span(a);
      const [b0, b1] = span(b);
      return a0 < b1 + 10 && b0 < a1 + 10;
    };
    for (let i = 0; i < above.length; i++) {
      for (let j = i + 1; j < above.length; j++) {
        const [near, far] =
          Math.abs(above[i].column) <= Math.abs(above[j].column) ? [above[i], above[j]] : [above[j], above[i]];
        if (touch(near, far)) nameOnly.add(near.id);
        if (touch(near, far)) nameOnly.add(far.id);
      }
    }
  }
  return (
    <div className="sankey-wrap" ref={wrapRef}>
      <svg width={width} height={height} role="img" aria-label="Sankey diagram of income flowing into spending categories and savings">
        <g className="links">
          {layout.links.map((l: L) => {
            const s = l.source as N;
            const t = l.target as N;
            const key = `${s.id}->${t.id}`;
            // The link carries the value of its end farther from the hub (the child, for nested categories).
            const other = Math.abs(t.column) > Math.abs(s.column) ? t : s;
            const select = () =>
              onSelect?.({ key, nodeId: other.id, title: `${s.name} → ${t.name}`, group: l.group });
            const dim = selectedKey !== null && selectedKey !== key && s.id !== selectedKey && t.id !== selectedKey;
            return (
              <path
                key={key}
                d={ribbon(l)}
                className={`link g-${l.group}${dim ? ' dim' : ''}${selectedKey === key ? ' hot' : ''}${onSelect ? ' clickable' : ''}`}
                onClick={select}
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
            const isLeft = n.column < 0;
            const clickable = !!onSelect;
            const select = () => onSelect?.({ key: n.id, nodeId: n.id, title: isHub ? 'Total inflow' : n.name, group: n.group });
            const cy = (y0 + y1) / 2;
            const labelX = isLeft ? x0 - 8 : x1 + 8;
            return (
              <g
                key={n.id}
                className={`node g-${n.group}${clickable ? ' clickable' : ''}`}
                tabIndex={0}
                role={clickable ? 'button' : undefined}
                aria-label={`${n.name}: ${fmtMoney(n.value ?? 0)}`}
                onClick={select}
                onKeyDown={(e) => {
                  if (clickable && (e.key === 'Enter' || e.key === ' ')) {
                    e.preventDefault();
                    select();
                  }
                }}
              >
                {/* Generous invisible hit target around the node bar */}
                <rect className="hit" x={x0 - 6} y={y0 - 4} width={x1 - x0 + 12} height={Math.max(8, y1 - y0 + 8)} />
                <rect className="bar" x={x0} y={y0} width={x1 - x0} height={Math.max(2, y1 - y0)} rx={2} />
                {isHub || layout.branches.has(n.id) ? (
                  // Above the bar, leaning left (toward the hub, for spending-side
                  // branches): over the straight ribbon feeding the node and away
                  // from its own fan, leaving the gap after the hub for the next
                  // column's label. Income-side branches lean right, toward the hub.
                  <text
                    x={isLeft ? x0 : x1}
                    y={y0 - 10}
                    textAnchor={isLeft ? 'start' : 'end'}
                    className="label"
                  >
                    <tspan className="name">{n.name}</tspan>
                    {!nameOnly.has(n.id) && (
                      <tspan className="value" dx={6}>
                        {fmtMoney(n.value ?? 0)}
                      </tspan>
                    )}
                  </text>
                ) : (
                  spacing.mode === 'two-line' ? (
                    <text x={labelX} y={cy} textAnchor={isLeft ? 'end' : 'start'} className="label">
                      <tspan className="name" x={labelX} dy="-0.2em">
                        {n.name}
                      </tspan>
                      <tspan className="value" x={labelX} dy="1.25em">
                        {fmtMoney(n.value ?? 0)} · {pctOfIncome(n.value ?? 0)}
                      </tspan>
                    </text>
                  ) : (
                    // When space is too tight even for one line, the smallest
                    // nodes go unlabelled; their aria-label still names them.
                    Math.max(spacing.slot, y1 - y0) >= 12 && (
                      <text x={labelX} y={cy} dy="0.35em" textAnchor={isLeft ? 'end' : 'start'} className="label compact">
                        <tspan className="name">{n.name}</tspan>
                        <tspan className="value" dx={6}>
                          {fmtMoney(n.value ?? 0)}
                        </tspan>
                      </text>
                    )
                  )
                )}
              </g>
            );
          })}
        </g>
      </svg>
    </div>
  );
}
