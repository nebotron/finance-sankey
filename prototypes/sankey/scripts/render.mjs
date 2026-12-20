// Renders several Sankey layout prototypes from the app's sample data to PNGs in ../out.
// Each prototype gets two datasets: the app's current 3-column shape, and a deeper
// 4-column shape (income → hub → buckets → categories) where alignment problems compound.
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { sankey, sankeyLinkHorizontal, sankeyLeft, sankeyJustify } from 'd3-sankey';
import * as echarts from 'echarts';
// Playwright is preinstalled globally in CI/dev containers; fall back to a local install.
const { chromium } = await import('playwright').catch(() => createRequire(import.meta.url)('playwright'));

const require = createRequire(import.meta.url);
const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');
const outDir = path.join(root, 'out');
fs.mkdirSync(outDir, { recursive: true });

const flat = JSON.parse(fs.readFileSync(path.join(root, 'sample-flows.json'), 'utf8'));
const INCOME = flat.income;

const C = {
  income: '#257de0',
  tax: '#f47230',
  spend: '#00b894',
  saved: '#8a8a8a',
  shortfall: '#8a8a8a',
  hub: '#4d4d4d',
  text: '#191919',
  muted: '#666666',
};
const FONT = "system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif";
const money = (v) => (v >= 1000 ? `$${(v / 1000).toFixed(v >= 100000 ? 0 : 1)}k` : `$${Math.round(v)}`);
const pct = (v) => `${((v / INCOME) * 100).toFixed(v / INCOME < 0.01 ? 1 : 0)}%`;
const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;');

// ---------- datasets ----------
function deepData() {
  const BUCKETS = {
    needs: ['rent', 'groceries', 'utilities', 'transport', 'insurance', 'health'],
    wants: ['shopping', 'restaurants', 'travel', 'subscriptions'],
  };
  const nodes = flat.nodes.filter((n) => n.group !== 'spend').map((n) => ({ ...n }));
  const links = flat.links.filter((l) => !l.target.startsWith('out:') || l.group === 'tax').map((l) => ({ ...l }));
  // Put buckets between Taxes and Saved, keeping the app's order otherwise.
  const savedIdx = nodes.findIndex((n) => n.id === '__saved');
  const bucketNodes = [];
  for (const [b, ids] of Object.entries(BUCKETS)) {
    const kids = flat.links.filter((l) => ids.some((id) => l.target === `out:${id}`));
    const total = kids.reduce((a, l) => a + l.value, 0);
    bucketNodes.push({ id: `b:${b}`, name: b === 'needs' ? 'Needs' : 'Wants', group: 'spend' });
    links.push({ source: '__hub', target: `b:${b}`, value: total, group: 'spend' });
    for (const k of kids) {
      nodes.push({ ...flat.nodes.find((n) => n.id === k.target) });
      links.push({ source: `b:${b}`, target: k.target, value: k.value, group: 'spend' });
    }
  }
  nodes.splice(savedIdx, 0, ...bucketNodes);
  // Keep hub links in node order (Taxes, Needs, Wants, Saved).
  const order = new Map(nodes.map((n, i) => [n.id, i]));
  links.sort((a, b) => order.get(a.source) - order.get(b.source) || order.get(a.target) - order.get(b.target));
  return { nodes, links };
}
const DATA = { flat: { nodes: flat.nodes, links: flat.links }, deep: deepData() };

// ---------- shared SVG helpers ----------
const svgDoc = (w, h, body, title) =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" font-family="${FONT}">` +
  `<rect width="${w}" height="${h}" fill="#fff"/>` +
  `<text x="16" y="24" font-size="14" font-weight="700" fill="${C.text}">${esc(title)}</text>` +
  body +
  `</svg>`;

function label(x, y, anchor, name, value, halo = false) {
  const h = halo ? ` stroke="#fff" stroke-width="4" stroke-linejoin="round" paint-order="stroke"` : '';
  return (
    `<text x="${x}" y="${y}" text-anchor="${anchor}"${h}>` +
    `<tspan x="${x}" dy="-0.2em" font-size="13" font-weight="600" fill="${C.text}">${esc(name)}</tspan>` +
    `<tspan x="${x}" dy="1.25em" font-size="12" fill="${C.muted}">${money(value)} · ${pct(value)}</tspan></text>`
  );
}

const ribbon = (x0, s0, s1, x1, t0, t1) => {
  const xm = (x0 + x1) / 2;
  return `M${x0},${s0}C${xm},${s0} ${xm},${t0} ${x1},${t0}L${x1},${t1}C${xm},${t1} ${xm},${s1} ${x0},${s1}Z`;
};

// ---------- A/B: d3-sankey (A = the app's current settings, B = tuned) ----------
function d3Variant({ nodes, links }, title, tuned) {
  const W = 1000;
  const GUTTER = 170;
  const TOP = 30 + 30;
  const right = nodes.filter((n) => !['income', 'shortfall', 'hub'].includes(n.group)).length;
  const left = nodes.length - right - 1;
  const H = Math.max(340, Math.max(right, left) * 46 + TOP + 10);
  let gen = sankey()
    .nodeId((d) => d.id)
    .nodeWidth(12)
    .nodePadding(30)
    .nodeSort(null)
    .extent([[GUTTER, TOP], [W - GUTTER, H - 10]]);
  if (tuned) {
    // Left-align (sinks stay in their natural column), sort links so ribbons don't cross,
    // and run many more relaxation passes.
    gen = gen.nodeAlign(sankeyLeft).iterations(64).nodePadding(24).linkSort(null);
  } else {
    gen = gen.nodeAlign(sankeyJustify);
  }
  const g = gen({ nodes: nodes.map((n) => ({ ...n })), links: links.map((l) => ({ ...l })) });
  const p = sankeyLinkHorizontal();
  let body = '<g fill="none">';
  for (const l of g.links)
    body += `<path d="${p(l)}" stroke="${C[l.group]}" stroke-opacity="0.38" stroke-width="${Math.max(1.5, l.width)}"/>`;
  body += '</g>';
  for (const n of g.nodes) {
    body += `<rect x="${n.x0}" y="${n.y0}" width="${n.x1 - n.x0}" height="${Math.max(2, n.y1 - n.y0)}" rx="2" fill="${C[n.group]}"/>`;
    const isLeft = n.group !== 'hub' && n.x0 < W / 2;
    const cy = (n.y0 + n.y1) / 2;
    if (n.group === 'hub')
      body += `<text x="${(n.x0 + n.x1) / 2}" y="${n.y0 - 10}" text-anchor="middle" font-size="13" font-weight="600" fill="${C.text}">${n.name} <tspan fill="${C.muted}" font-weight="400">${money(n.value)}</tspan></text>`;
    else body += label(isLeft ? n.x0 - 8 : n.x1 + 8, cy, isLeft ? 'end' : 'start', n.name, n.value);
  }
  return svgDoc(W, H, body, title);
}

// ---------- C/D: custom deterministic layouts ----------
// C "aligned": every node is placed at the height its flow leaves the parent, then overlaps
//   are resolved with a least-squares stack (isotonic regression), so columns line up and
//   each node gets a label-sized minimum slot.
// D "straight": parent ports are spaced to match their children, so every ribbon is a
//   perfectly horizontal band (parents draw as spans with segment gaps).
function columnsOf(nodes, links) {
  const col = new Map();
  const ins = (id) => links.filter((l) => l.target === id);
  const visit = (id) => {
    if (col.has(id)) return col.get(id);
    const parents = ins(id);
    const c = parents.length ? Math.max(...parents.map((l) => visit(l.source))) + 1 : 0;
    col.set(id, c);
    return c;
  };
  nodes.forEach((n) => visit(n.id));
  return col;
}

function placeStack(items, gap) {
  // items: {desired (top), size} in order. Least-squares positions with no overlap.
  const blocks = [];
  for (const it of items) {
    let b = { items: [it], size: it.size, sum: it.desired, n: 1 };
    b.top = b.sum / b.n;
    while (blocks.length) {
      const prev = blocks[blocks.length - 1];
      if (prev.top + prev.size + gap <= b.top) break;
      blocks.pop();
      const offset = prev.size + gap;
      b = {
        items: [...prev.items, ...b.items],
        size: prev.size + gap + b.size,
        sum: prev.sum + (b.sum - offset * b.n),
        n: prev.n + b.n,
      };
      b.top = b.sum / b.n;
    }
    blocks.push(b);
  }
  for (const b of blocks) {
    let y = b.top;
    for (const it of b.items) {
      it.top = y;
      y += it.size + gap;
    }
  }
}

function customLayout({ nodes, links }, title, mode) {
  const W = 1000;
  const LG = 170;
  const RG = 190;
  const KY = 430 / INCOME; // px per dollar: the hub is ~430px tall
  const MIN_SLOT = 34;
  const GAP = 10;
  const BAR = 12;
  const col = columnsOf(nodes, links);
  const nCols = Math.max(...col.values()) + 1;
  const colX = (c) => LG + (c * (W - LG - RG - BAR)) / (nCols - 1);
  const N = new Map(nodes.map((n) => [n.id, { ...n, col: col.get(n.id), outs: [], ins: [] }]));
  for (const l of links) {
    const L = { ...l, s: N.get(l.source), t: N.get(l.target), h: l.value * KY };
    L.s.outs.push(L);
    L.t.ins.push(L);
  }
  for (const n of N.values()) {
    n.value = Math.max(n.ins.reduce((a, l) => a + l.value, 0), n.outs.reduce((a, l) => a + l.value, 0));
    n.h = n.value * KY;
    n.slot = Math.max(n.h, MIN_SLOT);
  }
  const byCol = Array.from({ length: nCols }, (_, c) => [...N.values()].filter((n) => n.col === c));
  const hub = N.get('__hub');
  const anchor = hub.col;

  if (mode === 'aligned') {
    hub.top = 0;
    hub.slot = hub.h;
    const portCenters = (parent, side) => {
      // Packed ports on the parent's bar, in link order; returns map child id → port centre.
      const m = new Map();
      let y = parent.top + (parent.slot - parent.h) / 2;
      for (const l of side === 'out' ? parent.outs : parent.ins) {
        m.set(side === 'out' ? l.t.id : l.s.id, y + l.h / 2);
        y += l.h;
      }
      return m;
    };
    for (let c = anchor + 1; c < nCols; c++) {
      const items = byCol[c].map((n) => {
        const ys = n.ins.map((l) => portCenters(l.s, 'out').get(n.id));
        return { n, size: n.slot, desired: ys.reduce((a, b) => a + b, 0) / ys.length - n.slot / 2 };
      });
      placeStack(items, GAP);
      items.forEach((it) => (it.n.top = it.top));
    }
    for (let c = anchor - 1; c >= 0; c--) {
      const items = byCol[c].map((n) => {
        const ys = n.outs.map((l) => portCenters(l.t, 'in').get(n.id));
        return { n, size: n.slot, desired: ys.reduce((a, b) => a + b, 0) / ys.length - n.slot / 2 };
      });
      placeStack(items, GAP);
      items.forEach((it) => (it.n.top = it.top));
    }
    for (const n of N.values()) {
      n.y0 = n.top + (n.slot - n.h) / 2;
      n.y1 = n.y0 + n.h;
    }
    // Ports: packed on each bar, ordered by the other end's position (fewest crossings).
    for (const n of N.values()) {
      let y = n.y0;
      for (const l of [...n.outs].sort((a, b) => a.t.y0 - b.t.y0)) (l.sy0 = y), (y += l.h), (l.sy1 = y);
      y = n.y0;
      for (const l of [...n.ins].sort((a, b) => a.s.y0 - b.s.y0)) (l.ty0 = y), (y += l.h), (l.ty1 = y);
    }
  } else {
    // straight: lay out leaves of the hub's subtree top to bottom, parents span their kids.
    let y = 0;
    const placeDown = (n) => {
      if (!n.outs.length) {
        n.top = y;
        y += n.slot + GAP;
        n.y0 = n.top + (n.slot - n.h) / 2;
        n.y1 = n.y0 + n.h;
        n.inCenter = n.top + n.slot / 2;
        return;
      }
      for (const l of n.outs) placeDown(l.t);
      for (const l of n.outs) {
        // Each out-port sits exactly level with its child's in-port.
        l.sy0 = l.t.inCenter - l.h / 2;
        l.sy1 = l.sy0 + l.h;
        l.ty0 = l.sy0;
        l.ty1 = l.sy1;
      }
      const first = n.outs[0].sy0;
      const last = n.outs[n.outs.length - 1].sy1;
      n.inCenter = (first + last) / 2;
      n.y0 = first;
      n.y1 = last;
    };
    placeDown(hub);
    // Sources: stacked and centred on the hub, hub's in-ports level with each source.
    const srcs = byCol[0];
    const total = srcs.reduce((a, n) => a + n.slot, 0) + GAP * (srcs.length - 1);
    let sy = hub.inCenter - total / 2;
    for (const n of srcs) {
      n.top = sy;
      n.y0 = sy + (n.slot - n.h) / 2;
      n.y1 = n.y0 + n.h;
      sy += n.slot + GAP;
      for (const l of n.outs) {
        l.sy0 = n.y0;
        l.sy1 = n.y1;
        l.ty0 = n.y0;
        l.ty1 = n.y1;
      }
    }
    hub.y0 = Math.min(hub.y0, srcs[0].y0);
    hub.y1 = Math.max(hub.y1, srcs[srcs.length - 1].y1);
  }

  // Normalise to the canvas.
  const all = [...N.values()];
  const minY = Math.min(...all.map((n) => Math.min(n.y0, n.top ?? n.y0)));
  const maxY = Math.max(...all.map((n) => Math.max(n.y1, (n.top ?? n.y0) + n.slot)));
  const TOP = 70;
  const dy = TOP - minY;
  const H = Math.ceil(maxY - minY + TOP + 20);
  const Y = (v) => v + dy;

  let body = '';
  for (const n of all)
    for (const l of n.outs)
      body += `<path d="${ribbon(colX(n.col) + BAR, Y(l.sy0), Y(l.sy1), colX(l.t.col), Y(l.ty0), Y(l.ty1))}" fill="${C[l.group]}" fill-opacity="0.38"/>`;
  for (const n of all) {
    const x = colX(n.col);
    if (mode === 'straight' && n.outs.length > 1) {
      // Span bar: one segment per port, joined by a thin spine so it reads as one node.
      body += `<rect x="${x + BAR / 2 - 1}" y="${Y(n.y0)}" width="2" height="${n.y1 - n.y0}" fill="${C[n.group]}" opacity="0.5"/>`;
      // In-ports on the left half, out-ports on the right half, so they never overlap.
      const half = n.ins.length ? BAR / 2 : BAR;
      for (const l of n.outs) body += `<rect x="${x + BAR - half}" y="${Y(l.sy0)}" width="${half}" height="${Math.max(1, l.h)}" fill="${C[n.group]}"/>`;
      for (const l of n.ins) body += `<rect x="${x}" y="${Y(l.ty0)}" width="${BAR / 2}" height="${Math.max(1, l.h)}" fill="${C[n.group]}"/>`;
    } else {
      body += `<rect x="${x}" y="${Y(n.y0)}" width="${BAR}" height="${Math.max(2, n.y1 - n.y0)}" rx="2" fill="${C[n.group]}"/>`;
    }
    const cy = Y(mode === 'straight' && n.outs.length > 1 ? n.inCenter : (n.y0 + n.y1) / 2);
    if (n.id === '__hub')
      body += `<text x="${x + BAR / 2}" y="${Y(n.y0) - 10}" text-anchor="middle" font-size="13" font-weight="600" fill="${C.text}">${n.name} <tspan fill="${C.muted}" font-weight="400">${money(n.value)}</tspan></text>`;
    else if (n.col === 0) body += label(x - 8, cy, 'end', n.name, n.value);
    else body += label(x + BAR + 8, cy, 'start', n.name, n.value, n.outs.length > 0);
  }
  return svgDoc(W, H, body, title);
}

// ---------- E: ECharts (server-side SVG) ----------
function echartsVariant({ nodes, links }, title) {
  const W = 1000;
  const right = nodes.filter((n) => !['income', 'shortfall', 'hub'].includes(n.group)).length;
  const H = Math.max(420, right * 40 + 80);
  const chart = echarts.init(null, null, { renderer: 'svg', ssr: true, width: W, height: H });
  const byId = new Map(nodes.map((n) => [n.id, n]));
  chart.setOption({
    animation: false,
    textStyle: { fontFamily: FONT },
    title: { text: title, left: 16, top: 10, textStyle: { fontSize: 14, color: C.text } },
    series: [
      {
        type: 'sankey',
        left: 170,
        right: 190,
        top: 60,
        bottom: 20,
        nodeWidth: 12,
        nodeGap: 14,
        nodeAlign: 'left',
        layoutIterations: 32,
        draggable: false,
        labelLayout: { moveOverlap: 'shiftY' }, // ECharts' built-in label collision nudge
        data: nodes.map((n) => ({
          name: n.id,
          itemStyle: { color: C[n.group], borderWidth: 0 },
          label: n.group === 'income' ? { position: 'left', align: 'right' } : { position: 'right' },
        })),
        links: links.map((l) => ({ source: l.source, target: l.target, value: l.value, lineStyle: { color: C[l.group], opacity: 0.38 } })),
        lineStyle: { curveness: 0.5 },
        label: {
          formatter: (p) => {
            const n = byId.get(p.name);
            return `{n|${n.name}}\n{v|${money(p.value)} · ${pct(p.value)}}`;
          },
          rich: { n: { fontSize: 13, fontWeight: 600, color: C.text, lineHeight: 16 }, v: { fontSize: 12, color: C.muted, lineHeight: 15 } },
        },
      },
    ],
  });
  const svg = chart.renderToSVGString();
  chart.dispose();
  return svg.replace('<svg ', '<svg style="background:#fff" ');
}

// ---------- F: Plotly (rendered in the browser) ----------
function plotlyPage({ nodes, links }, title) {
  const idx = new Map(nodes.map((n, i) => [n.id, i]));
  const right = nodes.filter((n) => !['income', 'shortfall', 'hub'].includes(n.group)).length;
  const H = Math.max(420, right * 40 + 80);
  const value = new Map(nodes.map((n) => [n.id, 0]));
  for (const l of links) {
    value.set(l.target, value.get(l.target) + l.value);
  }
  for (const n of nodes) if (!value.get(n.id)) value.set(n.id, links.filter((l) => l.source === n.id).reduce((a, l) => a + l.value, 0));
  const hex = (c, a) => `rgba(${parseInt(c.slice(1, 3), 16)},${parseInt(c.slice(3, 5), 16)},${parseInt(c.slice(5, 7), 16)},${a})`;
  const trace = {
    type: 'sankey',
    arrangement: 'snap',
    node: {
      pad: 14,
      thickness: 12,
      line: { width: 0 },
      label: nodes.map((n) => `<b>${n.name}</b> ${money(value.get(n.id))} · ${pct(value.get(n.id))}`),
      color: nodes.map((n) => C[n.group]),
    },
    link: {
      source: links.map((l) => idx.get(l.source)),
      target: links.map((l) => idx.get(l.target)),
      value: links.map((l) => l.value),
      color: links.map((l) => hex(C[l.group], 0.38)),
    },
  };
  const layout = {
    title: { text: `<b>${title}</b>`, x: 0.015, font: { size: 14, color: C.text } },
    width: 1000,
    height: H,
    margin: { l: 20, r: 20, t: 50, b: 20 },
    font: { family: FONT, size: 12, color: C.text },
    paper_bgcolor: '#fff',
  };
  return { trace, layout, H };
}

// ---------- render everything ----------
const variants = [
  ['A-d3-current', 'A · d3-sankey, current app settings', (d, t) => d3Variant(d, t, false)],
  ['B-d3-tuned', 'B · d3-sankey tuned (left-align, sorted links, 64 passes)', (d, t) => d3Variant(d, t, true)],
  ['C-custom-aligned', 'C · Custom layout: aligned to parent ports + label slots', (d, t) => customLayout(d, t, 'aligned')],
  ['D-custom-straight', 'D · Custom layout: straight bands (spread parent ports)', (d, t) => customLayout(d, t, 'straight')],
  ['E-echarts', 'E · Apache ECharts sankey (left-align, label shiftY)', echartsVariant],
];

const browser = await chromium.launch();
const page = await browser.newPage({ deviceScaleFactor: 2 });
const written = [];
for (const [key, data] of Object.entries(DATA)) {
  for (const [id, title, fn] of variants) {
    const svg = fn(data, `${title} — ${key === 'flat' ? '3 columns' : '4 columns'}`);
    const file = path.join(outDir, `${id}-${key}.png`);
    await page.setContent(`<body style="margin:0">${svg}</body>`);
    await page.locator('svg').first().screenshot({ path: file });
    written.push(file);
  }
  const { trace, layout } = plotlyPage(data, `F · Plotly sankey (snap arrangement) — ${key === 'flat' ? '3 columns' : '4 columns'}`);
  await page.setContent('<body style="margin:0"><div id="p" style="width:1000px"></div></body>');
  await page.addScriptTag({ path: require.resolve('plotly.js-dist-min') });
  await page.evaluate(([t, l]) => Plotly.newPlot('p', [t], l, { staticPlot: true }), [trace, layout]);
  const file = path.join(outDir, `F-plotly-${key}.png`);
  await page.locator('#p').screenshot({ path: file });
  written.push(file);
}
await browser.close();
console.log(written.map((f) => path.relative(root, f)).join('\n'));
