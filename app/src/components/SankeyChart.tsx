import { useEffect, useMemo, useRef, useState } from 'react';
import { sankey, sankeyLinkHorizontal, type SankeyLink, type SankeyNode } from 'd3-sankey';
import type { FlowGroup, FlowLink, FlowNode } from '../lib/flows';
import { HUB_ID } from '../lib/flows';
import { fmtMoney, fmtMoneyExact, fmtPct } from '../lib/format';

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

interface Tip {
  x: number;
  y: number;
  value: number;
  title: string;
  detail: string;
  group: FlowGroup;
}

const LABEL_GUTTER = 170;
const TOP = 30;

export function SankeyChart({ nodes, links, income, onSelect, selectedKey = null }: Props) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(900);
  const [tip, setTip] = useState<Tip | null>(null);
  const [hoverState, setHover] = useState<string | null>(null);
  const hover = hoverState ?? selectedKey;

  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const ro = new ResizeObserver(([entry]) => setWidth(Math.max(640, Math.floor(entry.contentRect.width))));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const perColumn = new Map<number, number>();
  for (const n of nodes) perColumn.set(n.column, (perColumn.get(n.column) ?? 0) + 1);
  const tallest = Math.max(0, ...perColumn.values());
  const height = Math.max(340, tallest * 46 + TOP + 24);
  const minColumn = Math.min(0, ...nodes.map((n) => n.column));

  const layout = useMemo(() => {
    if (!nodes.length) return null;
    const gen = sankey<FlowNode, FlowLink>()
      .nodeId((d) => d.id)
      .nodeWidth(12)
      .nodePadding(30)
      .nodeSort(null)
      // Place nodes by their position in the category tree, so nested categories line up in columns either side of the hub.
      .nodeAlign((n) => (n as N).column - minColumn)
      .extent([
        [LABEL_GUTTER, TOP],
        [width - LABEL_GUTTER, height - 24],
      ]);
    return gen({ nodes: nodes.map((n) => ({ ...n })), links: links.map((l) => ({ ...l })) });
  }, [nodes, links, width, height, minColumn]);

  if (!layout) return null;
  const path = sankeyLinkHorizontal<FlowNode, FlowLink>();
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
            // The link carries the value of its end farther from the hub (the child, for nested categories).
            const other = Math.abs(t.column) > Math.abs(s.column) ? t : s;
            const select = () =>
              onSelect?.({ key, nodeId: other.id, title: `${s.name} → ${t.name}`, group: l.group });
            const dim = hover !== null && hover !== key && s.id !== hover && t.id !== hover;
            return (
              <path
                key={key}
                d={path(l) ?? undefined}
                className={`link g-${l.group}${dim ? ' dim' : ''}${hover === key ? ' hot' : ''}${onSelect ? ' clickable' : ''}`}
                strokeWidth={Math.max(1.5, l.width ?? 1)}
                onClick={select}
                onPointerMove={(e) => {
                  setHover(key);
                  showTip(e, { value: l.value, title: `${s.name} → ${t.name}`, detail: `${pctOfIncome(l.value)} of income`, group: l.group });
                }}
                onPointerLeave={hideTip}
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
                onPointerMove={(e) => {
                  setHover(n.id);
                  showTip(e, nodeTip(n));
                }}
                onFocus={(e) => {
                  setHover(n.id);
                  showTip(e, nodeTip(n));
                }}
                onPointerLeave={hideTip}
                onBlur={hideTip}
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
