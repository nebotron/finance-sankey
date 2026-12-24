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

/** Space between a node's bar and its label, and after the label, inside its column. */
const LABEL_PAD = 8;
/** Smallest gap between columns, for the ribbons. */
const MIN_COLUMN_GAP = 40;
/** Narrowest a label may be squeezed before the chart scrolls instead. */
const MIN_LABEL = 44;
/** Below this width (phones) the chart gets taller, and scrolls sideways rather than cutting labels to nothing. */
const NARROW = 600;
const NARROW_COLUMN_GAP = 28;
const NARROW_MIN_LABEL = 108;
/** Fingers can't hit a thin bar, so on touch screens a node's label is part of its tap target. */
const TOUCH = window.matchMedia('(pointer: coarse)').matches;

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

/** Height a column needs at scale `ky` (value → px). */
function columnHeight(values: number[], ky: number, sp: Spacing) {
  return values.reduce((a, v) => a + Math.max(v * ky, sp.slot), 0) + sp.gap * Math.max(0, values.length - 1);
}

/** Largest scale at which every column fits in `h` pixels. */
function solveScale(columns: number[][], h: number, sp: Spacing) {
  const biggest = Math.max(0, ...columns.map((c) => c.reduce((a, v) => a + v, 0)));
  let lo = 0;
  let hi = biggest > 0 ? h / biggest : 1;
  for (let i = 0; i < 40; i++) {
    const mid = (lo + hi) / 2;
    if (columns.every((c) => columnHeight(c, mid, sp) <= h)) lo = mid;
    else hi = mid;
  }
  return lo;
}

/**
 * Places slots of the given sizes, in order and `gap` apart, as close as
 * possible (least squares) to their desired tops, then keeps them within
 * [top, bottom]. Returns each slot's top.
 */
function placeNear(desired: number[], sizes: number[], gap: number, top: number, bottom: number) {
  type Block = { first: number; count: number; size: number; sum: number };
  const blocks: Block[] = [];
  desired.forEach((d, i) => {
    let b: Block = { first: i, count: 1, size: sizes[i], sum: d };
    // Merge with the block above while they overlap; a merged block sits at
    // the mean of its members' desired tops (each offset by its place in it).
    while (blocks.length) {
      const prev = blocks[blocks.length - 1];
      if (prev.sum / prev.count + prev.size + gap <= b.sum / b.count) break;
      blocks.pop();
      const offset = prev.size + gap;
      b = { first: prev.first, count: prev.count + b.count, size: offset + b.size, sum: prev.sum + b.sum - offset * b.count };
    }
    blocks.push(b);
  });
  const tops: number[] = [];
  for (const b of blocks) {
    let y = b.sum / b.count;
    for (let i = b.first; i < b.first + b.count; i++) {
      tops[i] = y;
      y += sizes[i] + gap;
    }
  }
  // Push down past the top edge, then back up from the bottom edge.
  let next = top;
  for (let i = 0; i < tops.length; i++) {
    tops[i] = Math.max(tops[i], next);
    next = tops[i] + sizes[i] + gap;
  }
  let limit = bottom;
  for (let i = tops.length - 1; i >= 0; i--) {
    tops[i] = Math.min(tops[i], limit - sizes[i]);
    limit = tops[i] - gap;
  }
  return tops;
}

/**
 * Lays out the flow chart in columns (income side, hub, spending side, with
 * nested categories in further columns). Unlike d3-sankey's fixed padding,
 * each node gets a slot at least one label tall with its bar centred in it,
 * so labels never collide, and the scale is solved so the busiest column
 * fills the height. Every node outside the hub starts level with the point
 * where its own ribbon leaves the node it hangs from, then nodes are nudged
 * apart only as much as needed, so neighbouring columns line up.
 */
function layoutFlows(
  nodes: FlowNode[],
  links: FlowLink[],
  width: number,
  height: number,
  sp: Spacing,
  colWidth: Map<number, number>,
  minGap: number,
) {
  const inflow = new Map<string, number>();
  const outflow = new Map<string, number>();
  for (const l of links) {
    outflow.set(l.source, (outflow.get(l.source) ?? 0) + l.value);
    inflow.set(l.target, (inflow.get(l.target) ?? 0) + l.value);
  }
  const valueOf = (id: string) => Math.max(inflow.get(id) ?? 0, outflow.get(id) ?? 0);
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
    colKeys.filter((c) => c !== 0).map((c) => columns.get(c)!.map((n) => valueOf(n.id))),
    innerH,
    sp,
  );
  // Each column is as wide as its widest label (plus the bar), so labels sit
  // inside their column and never over a ribbon; the rest is shared out as
  // equal gaps for the ribbons.
  const wOf = (col: number) => colWidth.get(col) ?? NODE_WIDTH;
  const used = colKeys.reduce((a, c) => a + wOf(c), 0);
  const gap = colKeys.length > 1 ? Math.max(minGap, (width - used) / (colKeys.length - 1)) : 0;
  const xStart = new Map<number, number>();
  let xCursor = 0;
  for (const c of colKeys) {
    xStart.set(c, Math.floor(xCursor));
    xCursor += wOf(c) + gap;
  }
  // The outermost columns put their labels outside the chart: the leftmost
  // column's bar sits at its right edge, the rightmost's at its left edge.
  // Inner columns hold their bar at the left and their label inside the
  // column, and their ribbons leave from the column's right edge, so a
  // ribbon's curve never runs under a label.
  const leftmost = colKeys[0];
  const rightmost = colKeys[colKeys.length - 1];
  const inner = (col: number) => col !== leftmost && col !== rightmost;
  const xOf = (col: number) => (xStart.get(col) ?? 0) + (col === leftmost && leftmost !== rightmost ? wOf(col) - NODE_WIDTH : 0);

  const placed = new Map<string, N>();
  // Columns nearest the hub first, so parents are placed before their children.
  for (const col of [...colKeys].sort((a, b) => Math.abs(a) - Math.abs(b))) {
    let list = columns.get(col)!;
    if (Math.abs(col) > 1) {
      // Keep each parent's children together, in the order their parents sit in
      // the column before, so ribbons don't cross (e.g. "Saved" is drawn last in
      // its column, so what's nested under it goes last here too).
      const parentY = (n: FlowNode) => placed.get(parentOf.get(n.id) ?? '')?.y0 ?? Infinity;
      list = list.map((n, i) => ({ n, i })).sort((a, b) => parentY(a.n) - parentY(b.n) || a.i - b.i).map((e) => e.n);
    }
    const x0 = xOf(col);
    const slots = list.map((n) => {
      const h = valueOf(n.id) * ky;
      return { n, h, slot: Math.max(h, sp.slot) };
    });
    const total = slots.reduce((a, s) => a + s.slot, 0) + sp.gap * Math.max(0, slots.length - 1);
    // Where each slot would like to sit: level with its ribbon's end on the
    // node it hangs from (ribbons are stacked on that node in this column's
    // order), or, with nothing to hang from, in a centred stack.
    const desired: number[] = [];
    const cursor = new Map<string, number>();
    let y = TOP + (innerH - total) / 2;
    for (const s of slots) {
      const parent = col === 0 ? undefined : placed.get(Math.abs(col) === 1 ? HUB_ID : (parentOf.get(s.n.id) ?? ''));
      if (parent) {
        const at = cursor.get(parent.id) ?? parent.y0 ?? 0;
        cursor.set(parent.id, at + s.h);
        desired.push(at + s.h / 2 - s.slot / 2);
      } else desired.push(y);
      y += s.slot + sp.gap;
    }
    const tops = placeNear(desired, slots.map((s) => s.slot), sp.gap, TOP, TOP + innerH);
    slots.forEach((s, i) => {
      const y0 = tops[i] + (s.slot - s.h) / 2;
      const x1 = inner(col) ? x0 + wOf(col) : x0 + NODE_WIDTH;
      placed.set(s.n.id, { ...s.n, value: valueOf(s.n.id), x0, x1, y0, y1: y0 + s.h } as N);
    });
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
  return {
    nodes: [...placed.values()],
    links: laid,
    width: xCursor - gap <= width + 1 ? width : Math.ceil(xCursor - gap),
    leftmost,
    rightmost,
  };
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

export function SankeyChart({ nodes, links, income, onSelect, selectedKey = null }: Props) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(900);
  const [avail, setAvail] = useState(() => window.innerHeight - 220);

  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const ro = new ResizeObserver(([entry]) => setWidth(Math.max(240, Math.floor(entry.contentRect.width))));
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
    // Phone browsers resize the window as their address bar slides away; only a
    // width change (e.g. rotating) should re-fit the chart there, or it would jump while scrolling.
    let lastWidth = window.innerWidth;
    const onResize = () => {
      if (TOUCH && window.innerWidth === lastWidth) return;
      lastWidth = window.innerWidth;
      measure();
    };
    window.addEventListener('resize', onResize);
    return () => {
      ro.disconnect();
      window.removeEventListener('resize', onResize);
    };
  }, []);

  // Fit the chart to the screen: the room measured above, and no taller than a
  // pleasant aspect ratio for the width. Labels tighten to fit, never the reverse.
  const perColumn = new Map<number, number>();
  for (const n of nodes) if (n.column !== 0) perColumn.set(n.column, (perColumn.get(n.column) ?? 0) + 1);
  const busiest = Math.max(0, ...perColumn.values());
  const narrow = width < NARROW;
  const minGap = narrow ? NARROW_COLUMN_GAP : MIN_COLUMN_GAP;
  const ideal = narrow ? Math.max(width, busiest * 24 + 140) : width * 0.6;
  const height = Math.round(Math.max(MIN_HEIGHT, Math.min(avail, ideal)));
  const spacing = useMemo(() => chooseSpacing(height - TOP - BOTTOM, busiest), [height, busiest]);

  // Width of each column: its widest label, plus the bar and padding (the
  // outermost columns' labels sit outside the chart, inner columns' inside
  // their column). When that won't fit the screen, the widest columns are
  // narrowed first and their labels shortened to fit (names with an
  // ellipsis, then the percentage and finally the amount dropped).
  const { colWidth, labels } = useMemo(() => {
    const inflow = new Map<string, number>();
    const outflow = new Map<string, number>();
    for (const l of links) {
      outflow.set(l.source, (outflow.get(l.source) ?? 0) + l.value);
      inflow.set(l.target, (inflow.get(l.target) ?? 0) + l.value);
    }
    const valueOf = (n: FlowNode) => Math.max(inflow.get(n.id) ?? 0, outflow.get(n.id) ?? 0);
    const nameSize = spacing.mode === 'two-line' ? 13 : 12;
    const full = (n: FlowNode) => {
      const v = valueOf(n);
      if (n.id === HUB_ID || spacing.mode === 'one-line') return { name: n.name, value: fmtMoney(v) };
      return { name: n.name, value: `${fmtMoney(v)} · ${income > 0 ? fmtPct(v / income) : '—'}` };
    };
    const valueSize = (n: FlowNode) => (spacing.mode === 'one-line' && n.id !== HUB_ID ? 11 : 12);
    const inline = (n: FlowNode) => spacing.mode === 'one-line' && n.id !== HUB_ID;
    const widthOf = (n: FlowNode, l: { name: string; value: string }) => {
      const nw = textWidth(l.name, nameSize, 600);
      const vw = l.value ? textWidth(l.value, valueSize(n), 400) : 0;
      return inline(n) ? nw + (l.value ? 6 + vw : 0) : Math.max(nw, vw);
    };

    // Natural label width per column, then cap the widest so everything fits.
    const natural = new Map<number, number>();
    for (const n of nodes) natural.set(n.column, Math.max(natural.get(n.column) ?? 0, widthOf(n, full(n))));
    const cols = [...natural.keys()].sort((x, y) => x - y);
    const chrome = NODE_WIDTH + LABEL_PAD * 2;
    const room = width - (cols.length - 1) * minGap - cols.length * chrome;
    let cap = Infinity;
    const sorted = [...natural.values()].sort((x, y) => x - y);
    if (sorted.reduce((x, y) => x + y, 0) > room) {
      let left = Math.max(0, room);
      for (let i = 0; i < sorted.length; i++) {
        const share = left / (sorted.length - i);
        if (sorted[i] > share) {
          cap = Math.max(narrow ? NARROW_MIN_LABEL : MIN_LABEL, share);
          break;
        }
        left -= sorted[i];
      }
    }

    const fit = (text: string, size: number, weight: number, max: number) => {
      if (textWidth(text, size, weight) <= max) return text;
      let lo = 0;
      let hi = text.length;
      while (lo < hi) {
        const mid = Math.ceil((lo + hi) / 2);
        if (textWidth(text.slice(0, mid).trimEnd() + '…', size, weight) <= max) lo = mid;
        else hi = mid - 1;
      }
      return lo > 0 ? text.slice(0, lo).trimEnd() + '…' : '';
    };
    const colWidth = new Map<number, number>();
    for (const c of cols) colWidth.set(c, Math.floor(chrome + Math.min(natural.get(c) ?? 0, cap)));
    const labels = new Map<string, { name: string; value: string; truncated: boolean }>();
    for (const n of nodes) {
      const max = Math.min(natural.get(n.column) ?? 0, cap);
      let l = full(n);
      if (widthOf(n, l) > max && !inline(n) && n.id !== HUB_ID) l = { ...l, value: fmtMoney(valueOf(n)) };
      if (inline(n)) {
        const vw = textWidth(l.value, 11, 400);
        if (widthOf(n, l) > max) {
          const nameRoom = max - 6 - vw;
          l = nameRoom >= textWidth('Abc…', 12, 600)
            ? { ...l, name: fit(l.name, 12, 600, nameRoom) }
            : { name: fit(l.name, 12, 600, max), value: '' };
        }
      } else {
        l = { name: fit(l.name, nameSize, 600, max), value: fit(l.value, 12, 400, max) };
      }
      labels.set(n.id, { ...l, truncated: l.name !== n.name || l.value !== full(n).value });
    }
    return { colWidth, labels };
  }, [nodes, links, income, spacing.mode, width]);

  const layout = useMemo(
    () => (nodes.length ? layoutFlows(nodes, links, width, height, spacing, colWidth, minGap) : null),
    [nodes, links, width, height, spacing, colWidth, minGap],
  );

  if (!layout) return null;
  const pctOfIncome = (v: number) => (income > 0 ? fmtPct(v / income) : '—');

  return (
    <>
    <div className="sankey-wrap" ref={wrapRef}>
      <svg width={layout.width} height={height} role="img" aria-label="Sankey diagram of income flowing into spending categories and savings">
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
            const clickable = !!onSelect;
            const select = () => onSelect?.({ key: n.id, nodeId: n.id, title: isHub ? 'Total inflow' : n.name, group: n.group });
            const cy = (y0 + y1) / 2;
            // Labels sit beside the bar: outside the chart for the outermost
            // columns, inside their own column for the inner ones.
            const onLeft = n.column === layout.leftmost && layout.leftmost !== layout.rightmost;
            const labelX = onLeft ? x0 - LABEL_PAD : x0 + NODE_WIDTH + LABEL_PAD;
            const anchor = onLeft ? 'end' : 'start';
            const label = labels.get(n.id) ?? { name: n.name, value: '', truncated: false };
            // An inner node spans its column as a tinted block, so its ribbons
            // run straight through the label before they curve. A node too thin
            // to hold its label gets no block behind the text (it would read as
            // a line through it); if ribbons leave it, the block starts after
            // the label to meet them.
            const labelH = spacing.mode === 'two-line' || isHub ? 34 : 18;
            const leaves = layout.links.some((l) => l.source === n);
            const labelW =
              (spacing.mode === 'one-line' && !isHub
                ? textWidth(label.name, 12, 600) + (label.value ? 6 + textWidth(label.value, 11, 400) : 0)
                : Math.max(textWidth(label.name, 13, 600), textWidth(label.value, 12, 400))) + 6;
            const labelEnd = labelX + labelW;
            const hitX0 = TOUCH && onLeft ? labelX - labelW : x0 - 6;
            const hitX1 = TOUCH && !onLeft ? Math.max(x1 + 6, labelEnd) : x1 + 6;
            const hitH = Math.max(TOUCH ? spacing.slot + spacing.gap : 8, y1 - y0 + 8);
            const blockStart = x1 - x0 <= NODE_WIDTH ? x1 : y1 - y0 >= labelH ? x0 : leaves ? Math.min(x1, labelEnd) : x1;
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
                {label.truncated && <title>{`${n.name}: ${fmtMoney(n.value ?? 0)} · ${pctOfIncome(n.value ?? 0)}`}</title>}
                {/* Generous invisible hit target around the node bar */}
                <rect className="hit" x={hitX0} y={TOUCH ? cy - hitH / 2 : y0 - 4} width={hitX1 - hitX0} height={hitH} />
                {blockStart < x1 && (
                  <rect className="block" x={blockStart} y={y0} width={x1 - blockStart} height={Math.max(2, y1 - y0)} rx={2} />
                )}
                <rect className="bar" x={x0} y={y0} width={NODE_WIDTH} height={Math.max(2, y1 - y0)} rx={2} />
                {isHub ? (
                  <text x={labelX} y={cy} textAnchor={anchor} className="label">
                    <tspan className="name" x={labelX} dy="-0.2em">
                      {label.name}
                    </tspan>
                    <tspan className="value" x={labelX} dy="1.25em">
                      {label.value}
                    </tspan>
                  </text>
                ) : (
                  spacing.mode === 'two-line' ? (
                    <text x={labelX} y={cy} textAnchor={anchor} className="label">
                      <tspan className="name" x={labelX} dy="-0.2em">
                        {label.name}
                      </tspan>
                      <tspan className="value" x={labelX} dy="1.25em">
                        {label.value}
                      </tspan>
                    </text>
                  ) : (
                    // When space is too tight even for one line, the smallest
                    // nodes go unlabelled; their aria-label still names them.
                    Math.max(spacing.slot, y1 - y0) >= 12 && (
                      <text x={labelX} y={cy} dy="0.35em" textAnchor={anchor} className="label compact">
                        <tspan className="name">{label.name}</tspan>
                        {label.value && (
                          <tspan className="value" dx={6}>
                            {label.value}
                          </tspan>
                        )}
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
    {narrow && layout.width > width && <p className="hint">Swipe sideways to see the whole chart. Tap a flow for its monthly history.</p>}
    </>
  );
}
